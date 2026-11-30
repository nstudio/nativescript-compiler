// A plugin's paging detector, as a chart plugin's: it awaits a handler typed to give a promise or nothing.
export type PageHandler = (dir: string, info: { page: number }) => Promise<void> | void;

export class PagingDetector {
  log: string[] = [];
  private page = 0;
  constructor(private readonly onPage: PageHandler) {}
  async fire(dir: string): Promise<void> {
    try {
      await this.onPage(dir, { page: ++this.page });
      this.log.push('after ' + dir);
    } finally {
      this.log.push('finally ' + dir);
    }
  }
}
