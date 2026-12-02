// @experimental-decorators
// VS Code DI parameter decorators (createDecorator / @IService) and generic type-parameter indexing (T[k]).
interface ServiceId<T> {
  (...args: any[]): void;
  type: T;
  readonly id: string;
}

const DI_TARGET = '$di$target';
const DI_DEPS = '$di$dependencies';

function createDecorator<T>(serviceId: string): ServiceId<T> {
  const id = function (target: any, _key: string, index: number) {
    if (target[DI_TARGET] === target) {
      target[DI_DEPS].push({ id: serviceId, index });
    } else {
      target[DI_DEPS] = [{ id: serviceId, index }];
      target[DI_TARGET] = target;
    }
  } as ServiceId<T>;
  return id;
}

interface ILogService {
  log(msg: string): void;
}
interface IThemeService {
  theme(): string;
}

const ILogService = createDecorator<ILogService>('logService');
const IThemeService = createDecorator<IThemeService>('themeService');

class EditorController {
  constructor(
    public readonly title: string,
    @ILogService public readonly logger: ILogService,
    @IThemeService public readonly themes: IThemeService,
  ) {}
}

const deps: { id: string; index: number }[] = (EditorController as any)[DI_DEPS];
console.log(
  (EditorController as any)[DI_TARGET] === EditorController,
  deps.length,
  deps.map((d) => `${d.index}:${d.id}`).join(','),
);

function sumRecord<T extends Record<string, number>>(rec: T): number {
  let total = 0;
  for (const key in rec) {
    total += rec[key];
  }
  return total;
}

function bumpRecord<T extends Record<string, number>>(rec: T, key: keyof T & string, delta: number): number {
  const next = rec[key] + delta;
  (rec as any)[key] = next;
  return rec[key];
}

function pickAt<T extends readonly string[]>(items: T, i: number): string {
  return items[i];
}

const scores: Record<string, number> = { a: 10, b: 20, c: 30 };
console.log(sumRecord(scores), bumpRecord(scores, 'b', 5), sumRecord(scores));
console.log(pickAt(['alpha', 'beta', 'gamma'], 1));
