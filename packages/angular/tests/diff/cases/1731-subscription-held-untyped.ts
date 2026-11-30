// Subscriptions held untyped (`private sub: any`), of an EventEmitter and of an rxjs Subject: `closed` read and
// `unsubscribe()` called by name, and a second `unsubscribe()` doing nothing.
import { EventEmitter } from '@angular/core';
import { Subject } from 'rxjs';

const seen: string[] = [];

const emitter = new EventEmitter<number>();
const emitterSub: any = emitter.subscribe((n: number) => seen.push(`emitter:${n}`));
emitter.emit(1);
console.log('emitter closed before', emitterSub.closed, typeof emitterSub.unsubscribe, 'unsubscribe' in emitterSub);
emitterSub.unsubscribe();
emitter.emit(2);
console.log('emitter closed after', emitterSub.closed);
emitterSub.unsubscribe();

const subject = new Subject<string>();
const holder: { sub: any } = { sub: null };
holder.sub = subject.subscribe((s: string) => seen.push(`subject:${s}`));
subject.next('a');
console.log('subject closed before', holder.sub.closed);
holder.sub.unsubscribe();
subject.next('b');
console.log('subject closed after', holder.sub.closed);

console.log('seen', seen.join(','));
