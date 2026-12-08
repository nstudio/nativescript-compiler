// Corpus 01: Reactive stream pipeline (RxJS-style Observable, Subject, BehaviorSubject, pipeable operators, teardown).
type Unsubscribe = () => void;
interface Observer<T> {
  next: (value: T) => void;
  complete?: () => void;
}
type Operator<A, B> = (source: Observable<A>) => Observable<B>;

class Observable<T> {
  constructor(private readonly subscribeFn?: (observer: Observer<T>) => Unsubscribe | void) {}

  protected _subscribe(observer: Observer<T>): Unsubscribe | void {
    return this.subscribeFn?.(observer);
  }

  subscribe(observer: Observer<T>): Unsubscribe {
    let closed = false;
    const safe: Observer<T> = {
      next: (v) => {
        if (!closed) observer.next(v);
      },
      complete: () => {
        if (!closed) {
          closed = true;
          observer.complete?.();
        }
      },
    };
    const teardown = this._subscribe(safe);
    return () => {
      if (!closed) {
        closed = true;
        teardown?.();
      }
    };
  }

  pipe<B>(op1: Operator<T, B>): Observable<B>;
  pipe<B, C>(op1: Operator<T, B>, op2: Operator<B, C>): Observable<C>;
  pipe<B, C, D>(op1: Operator<T, B>, op2: Operator<B, C>, op3: Operator<C, D>): Observable<D>;
  pipe(...ops: Operator<any, any>[]): Observable<any> {
    let current: Observable<any> = this;
    for (const op of ops) current = op(current);
    return current;
  }
}

class Subject<T> extends Observable<T> {
  private readonly listeners: Observer<T>[] = [];
  constructor() {
    super();
  }
  protected override _subscribe(obs: Observer<T>): Unsubscribe {
    this.listeners.push(obs);
    return () => {
      const idx = this.listeners.indexOf(obs);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }
  next(value: T): void {
    for (const obs of [...this.listeners]) obs.next(value);
  }
  complete(): void {
    for (const obs of [...this.listeners]) obs.complete?.();
    this.listeners.length = 0;
  }
}

class BehaviorSubject<T> extends Subject<T> {
  private current: T;
  constructor(initial: T) {
    super();
    this.current = initial;
  }
  get value(): T {
    return this.current;
  }
  override subscribe(observer: Observer<T>): Unsubscribe {
    observer.next(this.current);
    return super.subscribe(observer);
  }
  override next(value: T): void {
    this.current = value;
    super.next(value);
  }
}

function map<A, B>(fn: (v: A) => B): Operator<A, B> {
  return (src) => new Observable<B>((obs) => src.subscribe({ next: (v) => obs.next(fn(v)), complete: () => obs.complete?.() }));
}

function filter<T>(pred: (v: T) => boolean): Operator<T, T> {
  return (src) => new Observable<T>((obs) => src.subscribe({ next: (v) => { if (pred(v)) obs.next(v); }, complete: () => obs.complete?.() }));
}

function scan<A, B>(acc: (prev: B, v: A) => B, seed: B): Operator<A, B> {
  return (src) =>
    new Observable<B>((obs) => {
      let state = seed;
      return src.subscribe({
        next: (v) => {
          state = acc(state, v);
          obs.next(state);
        },
        complete: () => obs.complete?.(),
      });
    });
}

const subject = new BehaviorSubject<number>(1);
const seen: string[] = [];
const unsub = subject
  .pipe(
    filter((n) => n % 2 === 1),
    map((n) => n * 10),
    scan((sum, n) => sum + n, 0),
  )
  .subscribe({
    next: (total) => seen.push(`t=${total}`),
    complete: () => seen.push('done'),
  });

subject.next(2);
subject.next(3);
subject.next(4);
subject.next(5);
unsub();
subject.next(7);
console.log(seen.join(','), 'current=' + subject.value);
