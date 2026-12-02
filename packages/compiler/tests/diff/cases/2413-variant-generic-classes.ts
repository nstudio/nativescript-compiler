// Variant generic app classes (VS Code LinkedList Node<any>, observableInternal Derived<any, any, any>, ArrayEdit<never>).
class Node<E> {
  static readonly Undefined = new Node<any>(undefined);

  element: E;
  next: Node<E>;
  prev: Node<E>;

  constructor(element: E) {
    this.element = element;
    this.next = Node.Undefined;
    this.prev = Node.Undefined;
  }
}

class LinkedList<E> {
  private _first: Node<E> = Node.Undefined;
  private _last: Node<E> = Node.Undefined;
  private _size = 0;

  get size(): number {
    return this._size;
  }

  push(element: E): () => void {
    const node = new Node(element);
    if (this._first === Node.Undefined) {
      this._first = node;
      this._last = node;
    } else {
      const oldLast = this._last;
      this._last = node;
      node.prev = oldLast;
      oldLast.next = node;
    }
    this._size += 1;
    let removed = false;
    return () => {
      if (!removed) {
        removed = true;
        this._remove(node);
      }
    };
  }

  shift(): E | undefined {
    if (this._first === Node.Undefined) return undefined;
    const res = this._first.element;
    this._remove(this._first);
    return res;
  }

  private _remove(node: Node<E>): void {
    if (node.prev !== Node.Undefined && node.next !== Node.Undefined) {
      node.prev.next = node.next;
      node.next.prev = node.prev;
    } else if (node.prev === Node.Undefined && node.next === Node.Undefined) {
      this._first = Node.Undefined;
      this._last = Node.Undefined;
    } else if (node.next === Node.Undefined) {
      this._last = this._last.prev;
      this._last.next = Node.Undefined;
    } else if (node.prev === Node.Undefined) {
      this._first = this._first.next;
      this._first.prev = Node.Undefined;
    }
    this._size -= 1;
  }

  toArray(): E[] {
    const out: E[] = [];
    for (let cur = this._first; cur !== Node.Undefined; cur = cur.next) {
      out.push(cur.element);
    }
    return out;
  }
}

const list = new LinkedList<string>();
const rmB = list.push('a');
const rmB2 = list.push('b');
list.push('c');
rmB2();
console.log(list.size, list.toArray().join(','), list.shift(), list.toArray().join(','));
rmB();

interface ILogger {
  onDerived(d: Derived<any, any>): void;
  onAutorun(a: Autorun<any>): void;
}

class Derived<T, TChange = void> {
  private _value: T;
  constructor(
    public readonly name: string,
    private readonly compute: () => T,
    logger: ILogger,
  ) {
    this._value = compute();
    logger.onDerived(this);
  }
  get(): T {
    return this._value;
  }
  recompute(_change?: TChange): T {
    this._value = this.compute();
    return this._value;
  }
}

class Autorun<TContext> {
  public runs = 0;
  constructor(
    public readonly name: string,
    public readonly ctx: TContext,
    logger: ILogger,
  ) {
    logger.onAutorun(this);
  }
  run(): number {
    return ++this.runs;
  }
}

const log: string[] = [];
const logger: ILogger = {
  onDerived(d) {
    log.push(`D:${d.name}=${String(d.get())}`);
  },
  onAutorun(a) {
    log.push(`A:${a.name}:${a.run()}`);
  },
};

let factor = 3;
const d = new Derived<number, string>('triple', () => factor * 7, logger);
const a = new Autorun<{ tag: string }>('watch', { tag: 'main' }, logger);
factor = 4;
console.log(d.recompute('changed'), a.ctx.tag, log.join('|'));

class EditBatch<T> {
  static readonly empty = new EditBatch<never>([]);
  constructor(public readonly items: readonly T[]) {}
  count(): number {
    return this.items.length;
  }
}

const emptyStr: EditBatch<string> = EditBatch.empty;
const filled = new EditBatch<string>(['x', 'y']);
console.log(emptyStr.count(), filled.count(), filled.items.join('+'));
