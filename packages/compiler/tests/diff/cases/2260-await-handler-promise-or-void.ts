// @plugin
// @swift ledger:modeCasesOneBackend
// A plugin awaiting a handler typed to give a promise or nothing (`Promise<void> | void`): either way the code after the await runs.
import { PagingDetector } from './helpers/plugin/paging.ts';

function syncPage(dir: string, info: { page: number }): Promise<void> | void {
  console.log('sync', dir, info.page);
}

async function main() {
  const sync = new PagingDetector(syncPage);
  await sync.fire('next');
  const later = new PagingDetector(async (dir, info) => {
    await Promise.resolve();
    console.log('async', dir, info.page);
  });
  await later.fire('prev');
  await later.fire('next');
  console.log(sync.log.join(', '));
  console.log(later.log.join(', '));
}
main();
