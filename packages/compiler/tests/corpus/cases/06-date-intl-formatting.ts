// Corpus 06: Date arithmetic, Intl formatting, and URL/URLSearchParams serialization (date-fns / web utility pattern).
function addDaysUTC(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function formatISODate(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const base = new Date('2026-01-29T12:30:00.000Z');
const nextWeek = addDaysUTC(base, 7);
console.log('dates', formatISODate(base), formatISODate(nextWeek));

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
console.log('num', nf.format(12345.6));

const baseUrl = new URL('https://api.example.com/v1/items');
const resolved = new URL('./search?q=' + encodeURIComponent('native swift+kotlin'), baseUrl);
const decoded = decodeURIComponent(resolved.href.split('q=')[1] ?? '');
console.log('url', resolved.href, decoded);
