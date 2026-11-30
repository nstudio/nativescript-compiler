// A plugin's pipeline of steps it makes from the classes given it and calls through its own interface.
export interface Step {
  run(input: string, next: (input: string) => string): string;
}

export type StepClass = new () => Step;

export function pipeline(classes: StepClass[]): (input: string) => string {
  const steps: Step[] = classes.map((cls) => new cls());
  return (input) => {
    let call = (s: string) => s;
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i];
      if (typeof step.run !== 'function') throw new TypeError(`step ${i} has no run method`);
      const next = call;
      call = (s: string) => step.run(s, next);
    }
    return call(input);
  };
}
