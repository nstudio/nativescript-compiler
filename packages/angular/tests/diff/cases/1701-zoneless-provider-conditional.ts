// An application config's change-detection providers, called alone or chosen by a conditional beside the app's own
// providers (as an app's main.ts gives them to bootstrapApplication): each call gives one entry of the list.
import '@angular/compiler';
import { InjectionToken, provideZoneChangeDetection, provideZonelessChangeDetection } from '@angular/core';

const EXPERIMENTAL_ZONELESS = true;
const LABEL = new InjectionToken<string>('LABEL');

const conditional = { providers: [EXPERIMENTAL_ZONELESS ? provideZonelessChangeDetection() : [], { provide: LABEL, useValue: 'conditional' }] };
console.log('conditional', conditional.providers.length, typeof conditional.providers[0]);

const plain = { providers: [provideZonelessChangeDetection(), { provide: LABEL, useValue: 'plain' }] };
console.log('plain', plain.providers.length, typeof plain.providers[0]);

const zoned = { providers: [!EXPERIMENTAL_ZONELESS ? provideZonelessChangeDetection() : provideZoneChangeDetection({ eventCoalescing: true }), { provide: LABEL, useValue: 'zoned' }] };
console.log('zoned', zoned.providers.length, typeof zoned.providers[0]);
