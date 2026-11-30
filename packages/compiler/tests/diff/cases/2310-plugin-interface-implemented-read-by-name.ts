// @plugin-both
// App classes implementing a plugin's interface, made by the plugin from the classes it is given and called through that
// interface: a plain class, one extending a class, and one whose method is its base's.
import { pipeline, type Step } from './helpers/plugin/pipeline.ts';

class Trim implements Step {
  run(input: string, next: (input: string) => string): string {
    console.log('trim ran on', JSON.stringify(input));
    return next(input.trim());
  }
}

class Tagger {
  tag(): string {
    return '#';
  }
}

class Tag extends Tagger implements Step {
  run(input: string, next: (input: string) => string): string {
    console.log('tag ran on', JSON.stringify(input));
    return next(this.tag() + input);
  }
}

class Shout {
  run(input: string, next: (input: string) => string): string {
    console.log('shout ran on', JSON.stringify(input));
    return next(input.toUpperCase());
  }
}

class LoudStep extends Shout implements Step {}

const run = pipeline([Trim, Tag, LoudStep]);
console.log('result', run('  hello  '));
