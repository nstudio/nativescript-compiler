// @plugin-both
// One plugin's text node, made by a factory typed by its interface, is bound by another plugin that finds the `data`
// accessor on its prototype, keeps symbol-keyed state on it, and defines its own `data` accessor on it: the app's writes
// through the interface reach the second plugin's setter.
import { createTextNode, type TextNodeLike } from './helpers/plugin/text-node.ts';
import { adopt, nativeOf } from './helpers/plugin/text-proxy.ts';

type HostNode = TextNodeLike | { readonly kind: 'container' };

function setText(node: HostNode, text: string): void {
  if (!('data' in node)) return;
  if (node.data === text) return;
  node.text = text;
  node.data = text;
}

const nodes: HostNode[] = [createTextNode('Connecting...')];
const node = nodes[0] as TextNodeLike;
const native = adopt(node, node.data);
console.log(native.data, native.writes, nativeOf(node) === native);
setText(nodes[0], 'Live');
setText(nodes[0], '3 shown');
console.log(native.data, native.writes, node.data, node.text);
console.log(adopt(node, node.data) === native, native.data, Object.keys(node).join(','), Object.prototype.hasOwnProperty.call(node, 'data'));
