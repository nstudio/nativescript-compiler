import type { ModuleRules } from '@nstudio/nativescript-compiler/adapter-api';

export const modules: ModuleRules = {
  shims: {
    'svelte': `
    export declare function tick(): Promise<void>;
    export declare function onMount(fn: () => void | (() => void)): void;
    export declare function onDestroy(fn: () => void): void;
    export declare function createEventDispatcher<E extends Record<string, any> = Record<string, any>>(): <K extends keyof E>(type: K, detail?: E[K]) => boolean;
    `,
    'svelte/store': `
    import type { Sig } from '@nativescript/release';
    export interface Readable<T> extends Sig<T> { subscribe(run: (value: T) => void): () => void }
    export interface Writable<T> extends Readable<T> { set(value: T): void; update(fn: (value: T) => T): void }
    export declare function writable<T>(value: T): Writable<T>;
    export declare function readable<T>(value: T, start?: (set: (value: T) => void) => void | (() => void)): Readable<T>;
    export declare function derived<S, T>(stores: Readable<S>, fn: (value: S) => T): Readable<T>;
    export declare function get<T>(store: Readable<T>): T;
    `,
    '@nativescript-community/svelte-native': `
    export declare function navigate(options: { page: any; props?: Record<string, any> }): void;
    export declare function goBack(backEntry?: any): void;
    export declare function showModal<T = any, P = Record<string, any>>(options: { page: any; props?: P; animated?: boolean; fullscreen?: boolean; cancelable?: boolean }): Promise<T>;
    export declare function closeModal(result?: any): void;
    export declare function svelteNative(component: any, props?: any): void;
    export declare function svelteNativeNoFrame(component: any, props?: any): void;
    `,
    '@nativescript-community/svelte-native/dom': `
    export type NativeViewElementNode<T = any> = {
      nativeView: T;
    };
    `,
    '@nativescript-community/svelte-native/transitions': `
    import type { NativeViewElementNode } from './dom';
    export type TransitionParams = { delay?: number; duration?: number; easing?: any; collapse?: boolean };
    export type FlyParams = TransitionParams & { x?: number; y?: number };
    export type ScaleParams = TransitionParams & { start?: number };
    export declare function fade(params?: TransitionParams): (node: NativeViewElementNode<any>) => () => void;
    export declare function fly(params?: FlyParams): (node: NativeViewElementNode<any>) => () => void;
    export declare function slide(params?: TransitionParams): (node: NativeViewElementNode<any>) => () => void;
    export declare function scale(params?: ScaleParams): (node: NativeViewElementNode<any>) => () => void;
    export declare const easings: Record<string, any>;
    `,
  },
  componentExtensions: ['.svelte'],
};
