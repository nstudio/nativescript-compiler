// Returning an untyped Promise (`any` `.then(...)`) from a `Promise<T>` method adopts the promise instead of wrapping it
// in `Promise.resolve(...)`, and calling an erased generic `T | null` function into a typed nullable slot keeps null/value intact.
interface Profile {
  name: string;
  score: number;
}

class CompilationInfo {
  summary: string;
  constructor(summary: string) {
    this.summary = summary;
  }
  static fromNative(raw: any): CompilationInfo | null {
    if (!raw) return null;
    return new CompilationInfo(String(raw.summary ?? ''));
  }
}

class ShaderBox {
  private native: any;
  constructor(native: any) {
    this.native = native;
  }
  getCompilationInfo(): Promise<CompilationInfo> {
    const ret = this.native?.getInfo();
    if (ret) {
      return ret.then((info: any) => CompilationInfo.fromNative(info));
    }
    return Promise.resolve(new CompilationInfo('empty'));
  }
}

function loadJson<T>(raw: string): T | null {
  try {
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

class Holder {
  value: Profile | null;
  constructor(v: Profile | null) {
    this.value = v;
  }
}

async function main() {
  const box = new ShaderBox({
    getInfo: () => Promise.resolve({ summary: 'ok,done' }),
  });
  const info = await box.getCompilationInfo();
  console.log('shader:', info.summary);

  const emptyBox = new ShaderBox(null);
  const emptyInfo = await emptyBox.getCompilationInfo();
  console.log('empty:', emptyInfo.summary);

  const a = new Holder(loadJson<Profile>('{"name":"Ada","score":42}'));
  const b = new Holder(loadJson<Profile>(''));
  const c = new Holder(loadJson<Profile>('{bad'));
  console.log('loaded:', a.value?.name, a.value?.score, b.value === null, c.value === null);
}

main();
