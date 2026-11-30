// A chart plugin's charts, each of its own base class, and a detector typed to take one kind of chart that every kind
// is given to, as TypeScript lets structurally: the detector reads only what their common base declares.
interface LineData {
  points: number[];
}
interface BarData {
  points: number[];
}

export abstract class ChartView {
  label: string;
  constructor(label: string) {
    this.label = label;
  }
  get size(): number {
    return this.label.length;
  }
}
export abstract class LineChartBase extends ChartView {
  data: LineData | undefined;
}
export abstract class BarChartBase extends ChartView {
  data: BarData | undefined;
}

export class Detector {
  readonly label: string;
  constructor(chart: LineChartBase, readonly onPage: (dir: string) => void) {
    this.label = `${chart.label}/${chart.size}`;
  }
}

export class LineChart extends LineChartBase {
  detector: Detector;
  attach() {
    this.detector = new Detector(this, (dir) => console.log('line', dir));
  }
}
export class BarChart extends BarChartBase {
  detector: Detector;
  attach() {
    this.detector = new Detector(this, (dir) => console.log('bar', dir));
  }
}
