// @swift ledger:nativeSdk
// A native object the platform gives as nil where its typings say present (`NSURL.URLWithString('http://[')`), asserted
// to a type admitting undefined or null (`as NSURL | undefined`, `as (NSURL & {…}) | null`): held as the nil it is, which
// the program's own test sees.
const BAD = 'http://[';
function plain(s: string): string {
  const url = NSURL.URLWithString(s) as NSURL | undefined;
  if (!url) return 'none';
  return url.absoluteString!;
}
function nulled(s: string): string {
  const url = NSURL.URLWithString(s) as NSURL | null;
  return url === null || url === undefined ? 'none' : url.absoluteString!;
}
function marked(s: string): string {
  const url = NSURL.URLWithString(s) as (NSURL & { marker?: string }) | undefined;
  if (!url) return 'none';
  return url.absoluteString! + (url.marker ?? '');
}
function markedNull(s: string): string {
  const url = NSURL.URLWithString(s) as (NSURL & { marker?: string }) | null;
  return url ? url.absoluteString! : 'none';
}
function passed(s: string): string {
  return shown(NSURL.URLWithString(s) as NSURL | undefined);
}
function shown(url: NSURL | undefined): string {
  return url ? url.absoluteString! : 'missing';
}
console.log(plain(BAD), plain('https://a.b/'), nulled(BAD), nulled('https://c.d/'), marked(BAD), marked('https://e.f/'));
console.log(markedNull(BAD), markedNull('https://g.h/'), passed(BAD), passed('https://i.j/'));
