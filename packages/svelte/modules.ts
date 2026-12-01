import type { ModuleRules } from '@nstudio/nativescript-compiler/adapter-api';

export const modules: ModuleRules = {
  shims: {
    'svelte': `
    export declare function tick(): Promise<void>;
    export declare function onDestroy(fn: () => void): void;
    `,
    'svelte/store': `
    import type { Sig } from '@nativescript/release';
    export interface Writable<T> extends Sig<T> { set(value: T): void; update(fn: (value: T) => T): void }
    export declare function writable<T>(value: T): Writable<T>;
    export declare function get<T>(store: Writable<T>): T;
    `,
    '@nativescript-community/svelte-native': `
    export declare function navigate(options: { page: any; props?: Record<string, any> }): void;
    export declare function goBack(backEntry?: any): void;
    export declare function showModal<T = any, P = Record<string, any>>(options: { page: any; props?: P; animated?: boolean; fullscreen?: boolean }): Promise<T>;
    export declare function closeModal(result?: any): void;
    export declare function svelteNative(component: any, props?: any): void;
    export declare function svelteNativeNoFrame(component: any, props?: any): void;
    `,
    '@nativescript-community/svelte-native/dom': `
    export type NativeViewElementNode<T = any> = {
      nativeView: T;
    };
    `,
  },
  componentExtensions: ['.svelte'],
};
