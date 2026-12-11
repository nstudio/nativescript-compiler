// Deterministic trace normalization and secret/PII redaction for behavioral verification and session recording.
// Ensures credentials, auth tokens, cookies, and personal identifiers are never persisted into fixtures or recordings,
// and strips non-deterministic fields (timestamps, UUIDs, ephemeral ports, volatile headers) prior to equivalence diffing.
import { createHash } from 'node:crypto';
import type { TraceEvent } from './protocol.ts';

export const REDACTED_VALUE = '<REDACTED>';

export interface NormalizeOptions {
	/** Redact credentials, tokens, cookies, and sensitive keys (default: true). */
	redactSecrets?: boolean;
	/** Normalize ISO timestamps to `<TIMESTAMP>` (default: true). */
	normalizeTimestamps?: boolean;
	/** Normalize UUIDs to `<UUID>` (default: true). */
	normalizeUuids?: boolean;
	/** Normalize ephemeral localhost/127.0.0.1 ports to `:<PORT>` (default: true). */
	normalizeEphemeralPorts?: boolean;
	/** Additional object keys to drop or normalize as volatile. */
	volatileKeys?: readonly string[];
	/** Additional HTTP headers (lowercase) to ignore during comparison. */
	volatileHeaders?: readonly string[];
}

const SENSITIVE_KEY_PATTERN =
	/(?:^|[-_.])(authorization|proxy-authorization|cookie|set-cookie|password|passwd|pwd|secret|token|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|api[-_]?key|x-api-key|private[-_]?key|client[-_]?secret|session[-_]?id|jwt|bearer|credential|ssn|social[-_]?security|credit[-_]?card|card[-_]?number|cvv|cvc)(?:$|[-_.])/i;

const VOLATILE_KEY_SET = new Set([
	'timestamp',
	'timestampms',
	'createdat',
	'updatedat',
	'startedat',
	'endedat',
	'durationms',
	'elapsedms',
	'latencyms',
	'requestid',
	'traceid',
	'spanid',
	'correlationid',
	'nonce',
]);

export const DEFAULT_VOLATILE_HEADERS: ReadonlySet<string> = new Set([
	'date',
	'x-request-id',
	'x-trace-id',
	'x-correlation-id',
	'x-amzn-trace-id',
	'x-amz-request-id',
	'cf-ray',
	'etag',
	'user-agent',
	'age',
	'expires',
	'keep-alive',
	'connection',
	'content-length',
	'server',
	'via',
	'x-powered-by',
]);

const ISO_TIMESTAMP_RE = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})\b/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const URL_CREDENTIALS_RE = /(https?:\/\/)([^:/@\s]+):([^@\s]+)@/gi;
const EPHEMERAL_PORT_RE = /(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])):(\d{4,5})\b/gi;

/** Returns true when a key or HTTP header name denotes sensitive credential/secret material. */
export function isSensitiveKey(key: string): boolean {
	return SENSITIVE_KEY_PATTERN.test(key.trim());
}

/** Sanitizes a string by redacting bearer tokens, JWTs, URL credentials, and normalizing volatile tokens. */
export function normalizeString(input: string, opts: NormalizeOptions = {}): string {
	const redact = opts.redactSecrets !== false;
	const normTs = opts.normalizeTimestamps !== false;
	const normUuid = opts.normalizeUuids !== false;
	const normPort = opts.normalizeEphemeralPorts !== false;

	let out = input;
	if (redact) {
		out = out.replace(BEARER_RE, '$1 <REDACTED>');
		out = out.replace(JWT_RE, REDACTED_VALUE);
		out = out.replace(URL_CREDENTIALS_RE, '$1<REDACTED>:<REDACTED>@');
	}
	if (normTs) out = out.replace(ISO_TIMESTAMP_RE, '<TIMESTAMP>');
	if (normUuid) out = out.replace(UUID_RE, '<UUID>');
	if (normPort) out = out.replace(EPHEMERAL_PORT_RE, '$1:<PORT>');
	return out;
}

/** Normalizes a URL for deterministic network comparison (redacts query secrets, sorts query params, normalizes ephemeral ports). */
export function normalizeUrl(rawUrl: string, opts: NormalizeOptions = {}): string {
	const cleaned = normalizeString(rawUrl.trim(), opts);
	try {
		const parsed = new URL(cleaned);
		if (opts.redactSecrets !== false) {
			if (parsed.username) parsed.username = 'REDACTED';
			if (parsed.password) parsed.password = 'REDACTED';
		}
		const entries: Array<[string, string]> = [];
		parsed.searchParams.forEach((value, key) => {
			const lower = key.toLowerCase();
			if (opts.redactSecrets !== false && isSensitiveKey(lower)) {
				entries.push([key, REDACTED_VALUE]);
			} else {
				entries.push([key, normalizeString(value, opts)]);
			}
		});
		entries.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
		parsed.search = '';
		for (const [k, v] of entries) parsed.searchParams.append(k, v);
		return parsed.toString();
	} catch {
		return cleaned;
	}
}

/** Normalizes an HTTP headers map: lowercases keys, strips volatile headers, and redacts sensitive headers. */
export function normalizeHeaders(headers: Record<string, unknown> | undefined, opts: NormalizeOptions = {}): Record<string, string> {
	if (!headers || typeof headers !== 'object') return {};
	const volatile = new Set<string>(DEFAULT_VOLATILE_HEADERS);
	for (const h of opts.volatileHeaders ?? []) volatile.add(h.toLowerCase());
	const redact = opts.redactSecrets !== false;

	const out: Record<string, string> = {};
	for (const key of Object.keys(headers).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))) {
		const lower = key.toLowerCase();
		if (volatile.has(lower)) continue;
		const val = headers[key];
		if (val === undefined || val === null) continue;
		out[lower] = redact && isSensitiveKey(lower) ? REDACTED_VALUE : normalizeString(String(val), opts);
	}
	return out;
}

/** Recursively normalizes and redacts any JSON-compatible value while keeping key order deterministic. */
export function normalizeValue(value: unknown, opts: NormalizeOptions = {}, keyHint?: string): unknown {
	const redact = opts.redactSecrets !== false;
	const extraVolatile = new Set((opts.volatileKeys ?? []).map((k) => k.toLowerCase()));

	if (keyHint && redact && isSensitiveKey(keyHint)) {
		return REDACTED_VALUE;
	}
	if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') {
		return value;
	}
	if (typeof value === 'string') {
		return normalizeString(value, opts);
	}
	if (Array.isArray(value)) {
		return value.map((item) => normalizeValue(item, opts));
	}
	if (typeof value === 'object') {
		const obj = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(obj).sort()) {
			const lower = key.toLowerCase();
			if (VOLATILE_KEY_SET.has(lower) || extraVolatile.has(lower)) {
				continue;
			}
			if (lower === 'headers' && obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
				out[key] = normalizeHeaders(obj[key] as Record<string, unknown>, opts);
				continue;
			}
			if (lower === 'url' && typeof obj[key] === 'string') {
				out[key] = normalizeUrl(obj[key] as string, opts);
				continue;
			}
			out[key] = normalizeValue(obj[key], opts, key);
		}
		return out;
	}
	return normalizeString(String(value), opts);
}

/** Normalizes a single TraceEvent for equivalence comparison or safe recording persistence. */
export function normalizeTraceEvent(event: TraceEvent, opts: NormalizeOptions = {}): TraceEvent {
	const target =
		event.target === undefined
			? undefined
			: event.channel === 'network'
				? normalizeUrl(event.target, opts)
				: normalizeString(event.target, opts);
	return {
		v: event.v ?? 1,
		seq: event.seq,
		channel: event.channel,
		action: event.action,
		...(event.screen !== undefined ? { screen: event.screen } : {}),
		...(target !== undefined ? { target } : {}),
		...(event.payload !== undefined ? { payload: normalizeValue(event.payload, opts) } : {}),
		...(event.meta !== undefined ? { meta: normalizeValue(event.meta, opts) as Record<string, unknown> } : {}),
	};
}

/** Deterministic canonical JSON serialization with sorted object keys. */
export function canonicalJson(value: unknown): string {
	if (value === null) return 'null';
	if (value === undefined) return '"__NS_VERIFY_UNDEFINED__"';
	if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) {
		return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
	}
	if (typeof value === 'object') {
		const obj = value as Record<string, unknown>;
		const keys = Object.keys(obj).sort();
		return '{' + keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',') + '}';
	}
	return JSON.stringify(String(value));
}

/** SHA-256 hex digest of any canonical JSON value. */
export function hashCanonical(value: unknown): string {
	return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
