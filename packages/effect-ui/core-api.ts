import type { CoreApi, TypeScript } from '@nstudio/nativescript-compiler/adapter-api';

/** The compiler's own functions and state, from the compiler that loaded the adapter: set by its entry before any front end runs. */
export let core: CoreApi;

/** The compiler's TypeScript (`core.ts`), set with `core`: the adapter reads and makes the compiler's syntax trees with it, never with a TypeScript of its own. */
export let ts: CoreApi['ts'];

export declare namespace ts {
  export type CallExpression = TypeScript.CallExpression;
  export type ClassDeclaration = TypeScript.ClassDeclaration;
  export type ClassElement = TypeScript.ClassElement;
  export type Expression = TypeScript.Expression;
  export type ExpressionWithTypeArguments = TypeScript.ExpressionWithTypeArguments;
  export type GetAccessorDeclaration = TypeScript.GetAccessorDeclaration;
  export type Identifier = TypeScript.Identifier;
  export type MethodDeclaration = TypeScript.MethodDeclaration;
  export type Node = TypeScript.Node;
  export type PropertyDeclaration = TypeScript.PropertyDeclaration;
  export type SourceFile = TypeScript.SourceFile;
  export type Statement = TypeScript.Statement;
  export type TypeNode = TypeScript.TypeNode;
}

export function useCore(api: CoreApi): void {
  core = api;
  ts = api.ts;
}
