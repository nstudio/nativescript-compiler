// Pure-Node PNG decode/encode, perceptual pixel diffing, connected-component region clustering, and diff heatmap/side-by-side generation.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

export interface DecodedPng {
	width: number;
	height: number;
	rgba: Uint8Array;
}

export interface DiffRegion {
	x: number;
	y: number;
	width: number;
	height: number;
	pixels: number;
	percent: number;
}

export interface CompareOptions {
	/** Max per-channel RGB delta (0..255) ignored as anti-aliasing/subpixel noise (default 0: exact pixel match). */
	channelTolerance?: number;
	/** Fraction of top height to ignore (e.g. dynamic status bar if unmasked, default 0). */
	ignoreTopFraction?: number;
	/** Fraction of bottom height to ignore (home indicator / gesture pill, default 0.02). */
	ignoreBottomFraction?: number;
}

export interface PngDiffResult {
	width: number;
	height: number;
	totalPixels: number;
	differ: number;
	diffPercent: number;
	maxChannelDelta: number;
	bbox: [number, number, number, number] | null;
	regions: DiffRegion[];
}

/** A PNG's pixels as RGBA, for the 8-bit RGB and RGBA images the simulator and emulator write. */
export function decodePng(file: string): DecodedPng {
	const data = readFileSync(file);
	let at = 8,
		width = 0,
		height = 0,
		type = 0;
	const idat: Buffer[] = [];
	while (at < data.length) {
		const length = data.readUInt32BE(at),
			kind = data.toString('latin1', at + 4, at + 8),
			body = data.subarray(at + 8, at + 8 + length);
		if (kind === 'IHDR') {
			width = body.readUInt32BE(0);
			height = body.readUInt32BE(4);
			type = body[9];
			if (body[8] !== 8 || (type !== 2 && type !== 6) || body[12] !== 0) throw new Error(`${file}: only 8-bit RGB or RGBA PNGs without interlacing are read`);
		} else if (kind === 'IDAT') idat.push(body);
		else if (kind === 'IEND') break;
		at += 12 + length;
	}
	const bpp = type === 6 ? 4 : 3,
		stride = width * bpp,
		raw = inflateSync(Buffer.concat(idat)),
		out = new Uint8Array(width * height * 4);
	let prev = new Uint8Array(stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)],
			line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)),
			row = new Uint8Array(stride);
		for (let x = 0; x < stride; x++) {
			const a = x >= bpp ? row[x - bpp] : 0,
				b = prev[x],
				c = x >= bpp ? prev[x - bpp] : 0;
			const p = a + b - c,
				pa = Math.abs(p - a),
				pb = Math.abs(p - b),
				pc = Math.abs(p - c);
			const predicted = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
			row[x] = (line[x] + predicted) & 0xff;
		}
		for (let x = 0; x < width; x++) {
			out.set([row[x * bpp], row[x * bpp + 1], row[x * bpp + 2], bpp === 4 ? row[x * bpp + 3] : 255], (y * width + x) * 4);
		}
		prev = row;
	}
	return { width, height, rgba: out };
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(buf: Buffer): number {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, body: Buffer): Buffer {
	const header = Buffer.alloc(8);
	header.writeUInt32BE(body.length, 0);
	header.write(type, 4, 4, 'latin1');
	const crcBuf = Buffer.alloc(4);
	crcBuf.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), body])), 0);
	return Buffer.concat([header, body, crcBuf]);
}

/** Encodes 8-bit RGBA pixels as a standard PNG buffer. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
	const stride = width * 4;
	const raw = Buffer.alloc(height * (stride + 1));
	for (let y = 0; y < height; y++) {
		const dst = y * (stride + 1);
		raw[dst] = 0; // filter: None
		raw.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	ihdr[10] = 0; // compression
	ihdr[11] = 0; // filter
	ihdr[12] = 0; // interlace
	const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 6 })), pngChunk('IEND', Buffer.alloc(0))]);
}

/** Clusters differing pixels on a coarse grid into connected rectangular regions so card/margin mismatches are isolated. */
function clusterRegions(width: number, height: number, mask: Uint8Array, totalPixels: number, cellSize = 12): DiffRegion[] {
	const cols = Math.ceil(width / cellSize);
	const rows = Math.ceil(height / cellSize);
	const grid = new Uint32Array(cols * rows);
	for (let y = 0; y < height; y++) {
		const gy = Math.floor(y / cellSize) * cols;
		const rowOff = y * width;
		for (let x = 0; x < width; x++) {
			if (mask[rowOff + x]) grid[gy + Math.floor(x / cellSize)]++;
		}
	}
	const visited = new Uint8Array(cols * rows);
	const regions: DiffRegion[] = [];
	const queue: number[] = [];
	for (let idx = 0; idx < grid.length; idx++) {
		if (!grid[idx] || visited[idx]) continue;
		visited[idx] = 1;
		queue.length = 0;
		queue.push(idx);
		let minCx = idx % cols,
			maxCx = minCx,
			minCy = Math.floor(idx / cols),
			maxCy = minCy,
			pixels = 0;
		for (let head = 0; head < queue.length; head++) {
			const cur = queue[head];
			const cx = cur % cols;
			const cy = Math.floor(cur / cols);
			pixels += grid[cur];
			if (cx < minCx) minCx = cx;
			if (cx > maxCx) maxCx = cx;
			if (cy < minCy) minCy = cy;
			if (cy > maxCy) maxCy = cy;
			// 8-connectivity merges adjacent cells belonging to one visual card/element.
			for (let dy = -1; dy <= 1; dy++) {
				const ny = cy + dy;
				if (ny < 0 || ny >= rows) continue;
				for (let dx = -1; dx <= 1; dx++) {
					const nx = cx + dx;
					if (nx < 0 || nx >= cols) continue;
					const nIdx = ny * cols + nx;
					if (grid[nIdx] && !visited[nIdx]) {
						visited[nIdx] = 1;
						queue.push(nIdx);
					}
				}
			}
		}
		// Tighten the coarse cell box to exact differing pixel bounds inside the cluster.
		const xStart = minCx * cellSize;
		const yStart = minCy * cellSize;
		const xEnd = Math.min(width, (maxCx + 1) * cellSize);
		const yEnd = Math.min(height, (maxCy + 1) * cellSize);
		let x0 = xEnd,
			y0 = yEnd,
			x1 = xStart,
			y1 = yStart;
		for (let y = yStart; y < yEnd; y++) {
			const rowOff = y * width;
			for (let x = xStart; x < xEnd; x++) {
				if (!mask[rowOff + x]) continue;
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				if (y > y1) y1 = y;
			}
		}
		regions.push({
			x: x0,
			y: y0,
			width: Math.max(1, x1 - x0 + 1),
			height: Math.max(1, y1 - y0 + 1),
			pixels,
			percent: Number(((pixels / Math.max(1, totalPixels)) * 100).toFixed(3)),
		});
	}
	return regions.sort((a, b) => b.pixels - a.pixels).slice(0, 12);
}

/** Compares two decoded PNGs pixel by pixel, returning counts, percentage, max channel delta, bbox, and clustered regions. */
export function compareDecodedPng(x: DecodedPng, y: DecodedPng, options: CompareOptions = {}): { result: PngDiffResult; mask: Uint8Array } {
	const tol = Math.max(0, options.channelTolerance ?? 0);
	const ignoreTop = Math.max(0, options.ignoreTopFraction ?? 0);
	const ignoreBottom = Math.max(0, options.ignoreBottomFraction ?? 0.02);
	if (x.width !== y.width || x.height !== y.height) {
		const total = x.width * x.height;
		return {
			result: {
				width: x.width,
				height: x.height,
				totalPixels: total,
				differ: total,
				diffPercent: 100,
				maxChannelDelta: 255,
				bbox: [0, 0, x.width, x.height],
				regions: [{ x: 0, y: 0, width: x.width, height: x.height, pixels: total, percent: 100 }],
			},
			mask: new Uint8Array(total).fill(1),
		};
	}
	const yMin = Math.round(x.height * ignoreTop);
	const yMax = Math.max(yMin, x.height - Math.round(x.height * ignoreBottom));
	const totalPixels = x.width * Math.max(1, yMax - yMin);
	const mask = new Uint8Array(x.width * x.height);
	let differ = 0,
		maxChannelDelta = 0,
		x0 = Infinity,
		y0 = Infinity,
		x1 = -1,
		y1 = -1;
	for (let py = yMin; py < yMax; py++) {
		const rowOff = py * x.width;
		for (let px = 0; px < x.width; px++) {
			const idx = rowOff + px;
			const k = idx * 4;
			const dr = Math.abs(x.rgba[k] - y.rgba[k]);
			const dg = Math.abs(x.rgba[k + 1] - y.rgba[k + 1]);
			const db = Math.abs(x.rgba[k + 2] - y.rgba[k + 2]);
			const delta = Math.max(dr, dg, db);
			if (delta <= tol) continue;
			if (delta > maxChannelDelta) maxChannelDelta = delta;
			mask[idx] = 1;
			differ++;
			if (px < x0) x0 = px;
			if (py < y0) y0 = py;
			if (px > x1) x1 = px;
			if (py > y1) y1 = py;
		}
	}
	const regions = differ ? clusterRegions(x.width, x.height, mask, totalPixels) : [];
	return {
		result: {
			width: x.width,
			height: x.height,
			totalPixels,
			differ,
			diffPercent: Number(((differ / totalPixels) * 100).toFixed(4)),
			maxChannelDelta,
			bbox: differ ? [x0, y0, x1 + 1, y1 + 1] : null,
			regions,
		},
		mask,
	};
}

/** How many pixels two screenshots differ in, plus percentage, max delta, bbox, and clustered mismatch regions. */
export function comparePng(a: string, b: string, options: CompareOptions = {}): PngDiffResult {
	return compareDecodedPng(decodePng(a), decodePng(b), options).result;
}

function drawRect(rgba: Uint8Array, width: number, height: number, r: DiffRegion, color: [number, number, number], thickness = 2): void {
	const setPx = (x: number, y: number) => {
		if (x < 0 || x >= width || y < 0 || y >= height) return;
		const k = (y * width + x) * 4;
		rgba[k] = color[0];
		rgba[k + 1] = color[1];
		rgba[k + 2] = color[2];
		rgba[k + 3] = 255;
	};
	const x0 = Math.max(0, r.x - 1);
	const y0 = Math.max(0, r.y - 1);
	const x1 = Math.min(width - 1, r.x + r.width);
	const y1 = Math.min(height - 1, r.y + r.height);
	for (let t = 0; t < thickness; t++) {
		for (let x = x0; x <= x1; x++) {
			setPx(x, y0 + t);
			setPx(x, y1 - t);
		}
		for (let y = y0; y <= y1; y++) {
			setPx(x0 + t, y);
			setPx(x1 - t, y);
		}
	}
}

/**
 * Compares two PNG screenshots and optionally writes:
 * - `diffOut`: dimmed grayscale composite with differing pixels highlighted in magenta and clustered regions outlined in yellow.
 * - `sideBySideOut`: 3-panel `[Baseline JS | Compiled | Diff Heatmap]` image for one-glance visual inspection.
 */
export function compareAndRenderDiff(aFile: string, bFile: string, diffOut?: string, sideBySideOut?: string, options: CompareOptions = {}): PngDiffResult {
	const a = decodePng(aFile);
	const b = decodePng(bFile);
	const { result, mask } = compareDecodedPng(a, b, options);
	if (!result.differ || (!diffOut && !sideBySideOut)) return result;

	const w = a.width;
	const h = a.height;
	const diffRgba = new Uint8Array(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		const k = i * 4;
		if (mask[i]) {
			diffRgba[k] = 255;
			diffRgba[k + 1] = 20;
			diffRgba[k + 2] = 147;
			diffRgba[k + 3] = 255;
		} else {
			const lum = Math.round((a.rgba[k] * 0.299 + a.rgba[k + 1] * 0.587 + a.rgba[k + 2] * 0.114) * 0.45);
			diffRgba[k] = lum;
			diffRgba[k + 1] = lum;
			diffRgba[k + 2] = lum;
			diffRgba[k + 3] = 255;
		}
	}
	for (const r of result.regions) drawRect(diffRgba, w, h, r, [255, 214, 10], 2);
	if (diffOut) writeFileSync(diffOut, encodePng(w, h, diffRgba));

	if (sideBySideOut && a.width === b.width && a.height === b.height) {
		const gap = 8;
		const totalW = w * 3 + gap * 2;
		const strip = new Uint8Array(totalW * h * 4);
		// Fill separators with dark slate (#1e293b).
		for (let i = 0; i < totalW * h; i++) {
			const k = i * 4;
			strip[k] = 30;
			strip[k + 1] = 41;
			strip[k + 2] = 59;
			strip[k + 3] = 255;
		}
		const blit = (src: Uint8Array, offsetX: number) => {
			for (let y = 0; y < h; y++) {
				const sOff = y * w * 4;
				const dOff = (y * totalW + offsetX) * 4;
				strip.set(src.subarray(sOff, sOff + w * 4), dOff);
			}
		};
		blit(a.rgba, 0);
		blit(b.rgba, w + gap);
		blit(diffRgba, (w + gap) * 2);
		writeFileSync(sideBySideOut, encodePng(totalW, h, strip));
	}
	return result;
}

export interface BlankScreenAnalysis {
	/** Percentage (0..100) of sampled content pixels matching the dominant uniform color. */
	uniformPercent: number;
	/** Dominant RGB color of the content area. */
	dominantRgb: [number, number, number];
	/** True when the content area is nearly solid/blank (>= 96% one color). */
	isBlank: boolean;
}

/** Detects blank/solid screens (e.g. accidental white or black screen after broken navigation). */
export function analyzeBlankScreen(img: DecodedPng, options: { ignoreTopFraction?: number; ignoreBottomFraction?: number; blankThresholdPct?: number } = {}): BlankScreenAnalysis {
	const ignoreTop = Math.max(0, options.ignoreTopFraction ?? 0.06);
	const ignoreBottom = Math.max(0, options.ignoreBottomFraction ?? 0.04);
	const threshold = options.blankThresholdPct ?? 96;
	const yMin = Math.round(img.height * ignoreTop);
	const yMax = Math.max(yMin + 1, img.height - Math.round(img.height * ignoreBottom));
	const step = Math.max(1, Math.floor(Math.min(img.width, yMax - yMin) / 120));

	// Quantize to 5-bit buckets (step 8) to find the dominant background color quickly.
	const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
	let sampled = 0;
	for (let y = yMin; y < yMax; y += step) {
		const row = y * img.width;
		for (let x = 0; x < img.width; x += step) {
			const k = (row + x) * 4;
			const r = img.rgba[k],
				g = img.rgba[k + 1],
				b = img.rgba[k + 2];
			const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
			const entry = buckets.get(key);
			if (entry) {
				entry.count++;
				entry.rSum += r;
				entry.gSum += g;
				entry.bSum += b;
			} else {
				buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
			}
			sampled++;
		}
	}
	let best = { count: 0, rSum: 0, gSum: 0, bSum: 0 };
	for (const entry of buckets.values()) {
		if (entry.count > best.count) best = entry;
	}
	const domR = best.count ? Math.round(best.rSum / best.count) : 0;
	const domG = best.count ? Math.round(best.gSum / best.count) : 0;
	const domB = best.count ? Math.round(best.bSum / best.count) : 0;

	// Count all sampled pixels within ±10 per channel of the dominant color.
	let matching = 0;
	for (let y = yMin; y < yMax; y += step) {
		const row = y * img.width;
		for (let x = 0; x < img.width; x += step) {
			const k = (row + x) * 4;
			if (Math.abs(img.rgba[k] - domR) <= 10 && Math.abs(img.rgba[k + 1] - domG) <= 10 && Math.abs(img.rgba[k + 2] - domB) <= 10) {
				matching++;
			}
		}
	}
	const uniformPercent = Number(((matching / Math.max(1, sampled)) * 100).toFixed(2));
	return {
		uniformPercent,
		dominantRgb: [domR, domG, domB],
		isBlank: uniformPercent >= threshold,
	};
}
