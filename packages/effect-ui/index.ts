import type { CoreApi, FrameworkAdapter } from '@nstudio/nativescript-compiler/adapter-api';
import { useCore } from './core-api.ts';
import { transformEffectSource } from './transform.ts';

export default function adapter(core: CoreApi): FrameworkAdapter {
  useCore(core);
  return {
    apiVersion: 1,
    name: 'effect-ui',
    // Effect and @effect/ui are pure TypeScript and compile directly from their shipped sources.
    packages: [],
    behaviour: {
      schedule: 'now',
      eventScope: 'none',
      propsOrder: 'pre',
      deferBindings: false,
      insertion: 'built',
      listenersAfterBindings: false,
      effectScope: null,
      checkEveryBinding: 'off',
      slots: false,
      rowSignals: 'off',
      fragments: false,
    },
    reach: 'entry',
    modules: {
      transformSource: transformEffectSource,
    },
    frontEnd(app) {
      // Pure TypeScript app: the entry calls Application.run / MasonHost.run / NativeHost.run directly.
      return {
        components: [],
        modules: [...app.sources, app.entry],
        root: '',
        mounted: true,
      };
    },
  };
}
