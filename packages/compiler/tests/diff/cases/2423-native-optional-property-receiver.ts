// @lenient
// @swift ledger:nativeSdk
// A direct member read on a nullable native property or call (`u.baseURL.absoluteString`,
// `NSURL.URLWithString(bad).absoluteString`) must throw JavaScript's TypeError instead of force-unwrapping nil.
function readBase(raw: string): string {
  const u = NSURL.URLWithString(raw);
  try {
    return u.baseURL.absoluteString;
  } catch (e) {
    return (e as Error).name;
  }
}

function readDirect(raw: string): string {
  try {
    return NSURL.URLWithString(raw).absoluteString;
  } catch (e) {
    return (e as Error).name;
  }
}

console.log(readBase('https://a.b/'), readDirect('http://['), readDirect('https://c.d/'));
