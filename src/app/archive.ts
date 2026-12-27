import type { Hero } from '../contract/state.ts';
import { trim } from '../core/cause.ts';
import { keep } from '../core/path.ts';
import type { Store } from '../store/store.ts';
import { recentRuns } from './runs.ts';

const TRIALS = 20;
const LISTS = ['runs', 'trials', 'changes', 'path'] as const;
type List = (typeof LISTS)[number];
const recent: { [K in List]: (h: Hero) => readonly Hero[K][number][] } = { runs: (h) => recentRuns(h.runs), trials: (h) => h.trials.slice(-TRIALS), changes: (h) => trim(h.changes), path: (h) => keep(h.path) };

/**
 * Записать героя. В его файле и в окне — последние записи истории, остальные сначала уходят в архив и только потом убираются отсюда:
 * не записался архив — герой ждёт в памяти целиком. `alive` — героя ещё не удалили.
 */
export async function write(store: Store, h: Hero, alive: () => boolean = () => true): Promise<void> {
  const old = LISTS.flatMap((list) => { const stay = new Set<unknown>(recent[list](h)); return (h[list] as readonly unknown[]).filter((x) => !stay.has(x)).map((x) => ({ list, x })); });
  if (old.length > 0) {
    await store.archive(h.id, old.map(({ list, x }) => JSON.stringify({ list, ...(x as object) })));
    // Пока писали архив, героя могли удалить: запись вернула бы его файл.
    if (!alive()) return;
    // Пока писали архив, в истории могли появиться новые записи, а те же старые — уйти с другой записью: убираем и считаем только то, что ещё здесь.
    const gone = new Set<unknown>(old.map(({ x }) => x));
    const before = LISTS.reduce((n, list) => n + h[list].length, 0);
    const left = <T>(list: readonly T[]): T[] => list.filter((x) => !gone.has(x));
    Object.assign(h, { runs: left(h.runs), trials: left(h.trials), changes: left(h.changes), path: left(h.path) });
    h.archived = (h.archived ?? 0) + before - LISTS.reduce((n, list) => n + h[list].length, 0);
  }
  await store.saveHero(h);
}
