// @plugin-both
// A plugin view's setter under a run-time symbol calling its base's, `super[prop.setNative]?.(value)`: the base class's
// method, with this object as `this`, and undefined where no base declares one.
import { Leaf, Middle, colorProperty, visibilityProperty } from './helpers/plugin/symbol-setters.ts';

const leaf = new Leaf();
leaf[visibilityProperty.setNative]('hidden');
leaf[colorProperty.setNative]('red');
console.log(leaf.log.join(' | '));
console.log(leaf.baseSetter());

const middle = new Middle();
middle[visibilityProperty.setNative]('collapse');
console.log(middle.log.join(' | '));
