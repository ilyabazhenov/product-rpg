import type { Hero, Quest, Work } from '../contract/state.ts';
import { workFiles, type WorkFiles } from '../sources/repo.ts';
import type { Ctx } from './context.ts';
import { freeze, repoOf, share, workPlace, type Frozen } from './material.ts';
import { changed, printOf, sinceAnswer, worked } from './watch.ts';

/** Сделанное, каким оно было в одну минуту. Проверка судит по нему, а код тем временем можно менять. */
export interface Shot {
  work: Work | null;
  frozen: Frozen;
  /** Что лежало в коде. */
  print: string | null;
  /** Чем работа отличается от продукта: по этому узнаём, что её закоммитили. */
  files: WorkFiles;
  /** Код меняли после начала задания или после ответа, на котором оно стоит. */
  mine: boolean;
}

/** `folders` — без копий с GitHub: их обновим перед самой проверкой. */
export async function shoot(c: Ctx, h: Hero, q: Quest, work: Work | null, signal: AbortSignal, folders = false): Promise<Shot> {
  const seen = await sight(c, h, [q], work);
  const frozen = await freeze(c, h, { signal, folders, ...(work ? { work: workPlace(c.dataDir, h.id, work) } : {}) });
  return { work, frozen, print: seen.print, files: seen.files, mine: seen.mine[0]! };
}

/** То же для нескольких заданий: код снимаем один раз. */
export async function shootAll(c: Ctx, h: Hero, list: readonly Quest[], work: Work, signal: AbortSignal): Promise<Shot[]> {
  const { print, files, mine } = await sight(c, h, list, work);
  const all = share(c, await freeze(c, h, { signal, folders: true, work: workPlace(c.dataDir, h.id, work) }), list.length);
  return all.map((frozen, i) => ({ work, frozen, print, files, mine: mine[i]! }));
}

async function sight(c: Ctx, h: Hero, list: readonly Quest[], work: Work | null): Promise<{ print: string | null; files: WorkFiles; mine: boolean[] }> {
  const source = h.sources.find((s) => s.id === work?.sourceId);
  const print = await printOf(c, work);
  const files = work && work.kind !== 'branch' && source ? await workFiles(c.git, await repoOf(c, h.id, source), work.path) : { base: null, files: {} };
  const mine: boolean[] = [];
  for (const q of list) mine.push(work ? await changed(c, q, work).then(async (x) => x || (await sinceAnswer(c, h, q, work)) === true || (x === null && await worked(c, q, work)), () => false) : false);
  return { print, files, mine };
}
