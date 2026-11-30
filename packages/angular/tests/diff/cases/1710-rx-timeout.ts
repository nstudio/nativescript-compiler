// RxJS timeout(): a source that emits in time passes through, one that does not errors with TimeoutError or fails over to `with`.
import { Observable, of, NEVER, TimeoutError } from 'rxjs';
import { timeout } from 'rxjs/operators';

export function r3(): Observable<number> {
  return of(1).pipe(timeout(1000));
}

r3().subscribe((v) => console.log(`r3:${v}`));

NEVER.pipe(timeout(10)).subscribe({
  next: (v) => console.log(`never:${v}`),
  error: (e) => console.log(`never error:${e instanceof TimeoutError}:${e.name}`),
});

setTimeout(() => {
  NEVER.pipe(timeout({ each: 10, with: () => of('fallback') })).subscribe({
    next: (v) => console.log(`with:${v}`),
    complete: () => console.log('with:done'),
  });
}, 50);
