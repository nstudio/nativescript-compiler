// Nested records and arrays parsed from JSON (`Record<string, Record<string, boolean>>`, `Record<string, Item[]>`)
// and nullable `Array<any>` passed into a typed shape-array parameter convert every element rather than casting raw JSObjects.
interface ChatEntry {
  role: string;
  text: string;
}

function summarize(entries: ChatEntry[] | undefined): string {
  if (!entries?.length) return 'empty';
  return entries.map((e) => `${e.role}:${e.text}`).join('|');
}

function readNestedStatus(raw: string): Record<string, Record<string, Record<string, boolean>>> {
  return JSON.parse(raw);
}

function readGrouped(raw: string): Record<string, ChatEntry[]> {
  return JSON.parse(raw);
}

const status = readNestedStatus('{"2026-12-06":{"c1":{"mood":true,"sleep":false}}}');
console.log(status?.['2026-12-06']?.['c1']?.['mood'] === true, status?.['2026-12-06']?.['c1']?.['sleep'] === true, status?.['2026-12-06']?.['missing']?.['mood'] === true);

const grouped = readGrouped('{"t1":[{"role":"assistant","text":"hi"}]}');
console.log(summarize(grouped['t1']));

const maybeAny: Array<any> | undefined = JSON.parse('[{"role":"user","text":"hello"},{"role":"assistant","text":"welcome"}]') as Array<any>;
console.log(summarize(maybeAny));
const missingAny: Array<any> | undefined = undefined;
console.log(summarize(missingAny));
