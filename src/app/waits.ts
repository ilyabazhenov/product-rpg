import { STOPPED } from '../contract/api.ts';
import type { Wait, WaitKind } from '../contract/state.ts';
import { until } from '../platform/until.ts';

const S = 1000;
/** Сколько ждём каждую. Внутри у запросов и программ свои сроки короче: этот — на всё вместе. */
const LIMIT: Record<WaitKind, number> = {
  runners: 90 * S, heroes: 180 * S, recount: 600 * S, claude: 120 * S, repos: 75 * S, repo: 90 * S, type: 90 * S, folder: 120 * S, tests: 60 * S, start: 180 * S, cleanup: 600 * S,
};

/** Работа без своей строки у героя: поиск, опрос GitHub, пересчёт. У каждой есть ход в состоянии окна, отмена и предел времени. */
export interface Waits {
  /** По одной на вид: начатая раньше. */
  list(): Wait[];
  /** Отменили или вышел срок — ответ приходит сразу, даже если сама работа ещё убирается. */
  run<T>(kind: WaitKind, job: (signal: AbortSignal) => Promise<T>): Promise<T>;
  cancel(kind: WaitKind): void;
  close(): void;
}

export function createWaits(changed: () => void, limits: Partial<Record<WaitKind, number>> = {}): Waits {
  const now = new Set<{ view: Wait; stop: AbortController }>();
  const drop = (mine: (kind: WaitKind) => boolean): void => { for (const w of now) if (mine(w.view.kind)) w.stop.abort(new Error(STOPPED)); };
  return {
    list: () => [...now].map((w) => w.view).filter((v, i, all) => all.findIndex((x) => x.kind === v.kind) === i),
    async run(kind, job) {
      const w = { view: { kind, startedAt: new Date().toISOString() }, stop: new AbortController() };
      const { signal } = w.stop;
      const timer = setTimeout(() => w.stop.abort(new Error('Ответа не было слишком долго. Попробуйте ещё раз')), limits[kind] ?? LIMIT[kind]);
      now.add(w);
      changed();
      try { return await until(job(signal), signal); } catch (e) { throw signal.aborted ? signal.reason : e; } finally {
        clearTimeout(timer);
        now.delete(w);
        changed();
      }
    },
    cancel: (kind) => drop((k) => k === kind),
    close: () => drop(() => true),
  };
}
