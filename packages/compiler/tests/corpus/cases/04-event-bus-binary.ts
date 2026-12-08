// Corpus 04: Event bus with listener identity removal + binary packet framing over Uint8Array/DataView (Socket.IO pattern).
type Handler = (payload: Uint8Array) => void;

class EventBus {
  private readonly listeners = new Map<string, Handler[]>();

  on(event: string, fn: Handler): void {
    const list = this.listeners.get(event) ?? [];
    list.push(fn);
    this.listeners.set(event, list);
  }

  off(event: string, fn: Handler): void {
    const list = this.listeners.get(event);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  once(event: string, fn: Handler): void {
    const wrapper: Handler = (payload) => {
      this.off(event, wrapper);
      fn(payload);
    };
    this.on(event, wrapper);
  }

  emit(event: string, payload: Uint8Array): void {
    const list = this.listeners.get(event);
    if (!list) return;
    for (const fn of [...list]) fn(payload);
  }
}

function encodeFrame(kind: number, seq: number, body: number[]): Uint8Array {
  const buf = new ArrayBuffer(4 + body.length);
  const view = new DataView(buf);
  view.setUint8(0, kind);
  view.setUint16(1, seq, false);
  view.setUint8(3, body.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < body.length; i++) bytes[4 + i] = body[i];
  return bytes;
}

function decodeFrame(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = view.getUint8(0);
  const seq = view.getUint16(1, false);
  const len = view.getUint8(3);
  const sum = Array.from(bytes.subarray(4, 4 + len)).reduce((a, b) => a + b, 0);
  return `k=${kind},seq=${seq},len=${len},sum=${sum}`;
}

const bus = new EventBus();
const log: string[] = [];
const persistent: Handler = (pkt) => log.push('on:' + decodeFrame(pkt));
bus.on('msg', persistent);
bus.once('msg', (pkt) => log.push('once:' + decodeFrame(pkt)));

bus.emit('msg', encodeFrame(2, 513, [10, 20, 30]));
bus.emit('msg', encodeFrame(3, 7, [5, 6]));
bus.off('msg', persistent);
bus.emit('msg', encodeFrame(4, 9, [1]));
console.log(log.join(' | '));
