import type { Apart, BatchView, Effort, Hero, HeroView, Quest, Work } from '../contract/state.ts';
import { kitOf } from '../core/checks.ts';
import { inWork, needs } from '../core/quest.ts';
import { exists } from '../platform/files.ts';
import { allow, busy, type Ctx } from './context.ts';
import { byAgent, enqueue, unqueue } from './queue.ts';
import { shootAll } from './shot.ts';
import { heldBy, untouched, whereFrom } from './submit.ts';
import { look } from './watch.ts';
import { W } from './words/index.ts';

/** Общая проверка идёт: задания героя ждут или проверяются. */
const current = (c: Ctx, h: Hero) => [...c.jobs.values()].find((j) => j.queued && j.view.agent === undefined && j.view.heroId === h.id);
export const isLive = (c: Ctx, h: Hero): boolean => current(c, h) !== undefined || c.queue.some((w) => w.h === h && !byAgent(w));

/** Что от неё показать. Убранные и засчитанные иначе задания в остаток не входят; не осталось совсем ничего — показывать нечего. */
export function batchNow(c: Ctx, h: Hero): HeroView['batch'] {
  const b = h.batch;
  if (!b) return undefined;
  // Ответ записан раньше, чем проверка закончилась и попала в счёт: до тех пор задание ещё в остатке.
  const going = [...c.jobs.values()].map((j) => j.view.quest);
  const left = b.left.filter((id) => going.includes(id) || h.tasks.some((q) => q.id === id && inWork(q)));
  return left.length + b.accepted + b.refused + b.failed > 0 ? { ...b, left, live: isLive(c, h) } : undefined;
}

const idle = (q: Quest): boolean => q.state === 'sent' || q.state === 'failed';
/** Код запроса на слияние ещё надо скачать: такую работу проверяют отдельно. */
const near = (w: Work): boolean => w.kind !== 'branch';

async function apart(c: Ctx, h: Hero, q: Quest, place: Work | null): Promise<Apart | null> {
  if (!idle(q)) return 'checking';
  if (needs(kitOf(h.type), q).tests) return 'tests';
  const held = heldBy(h, q);
  if (held) return held === 'unreleased' ? 'release' : 'word';
  const works = c.works.get(q.id) ?? [];
  if (works.length === 0) return 'none';
  if (!works.some(near)) return 'branch';
  if (!place || !works.some((w) => w.path === place.path)) return 'place';
  const still = await untouched(c, h, q, place);
  return still === 'idle' ? 'none' : still;
}

/** Что войдёт в общую проверку. Место одно на все: не назвали или его больше нет — берём то, где изменения видны у большинства, а из них первое, где есть что проверять. */
export async function batchOf(c: Ctx, h: Hero, path: string | null): Promise<BatchView> {
  const list = h.tasks.filter(inWork);
  const all = list.filter(idle).flatMap((q) => (c.works.get(q.id) ?? []).filter(near));
  const places = [...new Map(all.map((w) => [w.path, w])).values()];
  const often = (w: Work): number => all.filter((x) => x.path === w.path).length;
  const at = async (place: Work | null): Promise<BatchView> => {
    const v: BatchView = { places, place: place?.path ?? null, ready: [], apart: [] };
    // По одному: каждое — это несколько запусков git.
    for (const q of list) { const why = await apart(c, h, q, place); if (why) v.apart.push({ quest: q.id, why }); else v.ready.push(q.id); }
    return v;
  };
  const named = places.find((w) => w.path === path);
  if (named) return at(named);
  const [first = null, ...others] = [...places].sort((a, b) => often(b) - often(a));
  const v = await at(first);
  if (v.ready.length === 0) for (const w of others) { const x = await at(w); if (x.ready.length > 0) return x; }
  return v;
}

interface Order { ids: readonly string[]; path: string; by: Effort | null; agreed: boolean; /** Продолжаем прерванную: её счёт. */ was?: Hero['batch'] }

/** Герой свободен для очереди. Оценка и испытание важнее: их ответы новее нашего снимка. */
function free(c: Ctx, h: Hero): void {
  const job = busy(c, h.id);
  if (job && job.view.kind !== 'recheck') throw new Error(W.common.busy);
  if (isLive(c, h)) throw new Error(W.batch.going);
}

/** Проверить задания по очереди. Код снимаем один раз, сейчас: дальше его можно менять. Не вышло — ни одно в очередь не встаёт. */
export async function checkAll(c: Ctx, h: Hero, o: Order, signal: AbortSignal): Promise<void> {
  free(c, h);
  await look(c, h, signal, 'later');
  signal.throwIfAborted();
  const from = whereFrom(h);
  const v = await batchOf(c, h, o.path);
  if (v.place !== o.path) throw new Error(W.tasks.noCopy);
  const ids = [...new Set(o.ids)];
  if (ids.length === 0) throw new Error(W.batch.nothing);
  if (!ids.every((id) => v.ready.includes(id))) throw new Error(W.batch.moved);
  const list = h.tasks.filter((q) => ids.includes(q.id));
  const work = v.places.find((w) => w.path === o.path)!;
  const judged = list.some((q) => needs(kitOf(h.type), q).judge);
  const permit = (agreed: boolean): void => {
    if (!judged) return;
    if (!o.by) throw new Error(W.tasks.judge);
    allow(c, h, o.by, agreed);
  };
  permit(o.agreed);
  const shots = await shootAll(c, h, list, work, signal);
  try {
    // Снимок большого проекта — это секунды: за них могли нажать ещё раз, убрать задание, сменить папку или забрать согласие.
    signal.throwIfAborted();
    free(c, h);
    if (c.heroes.get(h.id) !== h || whereFrom(h) !== from || !list.every((q) => h.tasks.includes(q) && idle(q))) throw new Error(W.batch.moved);
    permit(false);
  } catch (e) { await Promise.all(shots.map((s) => s.frozen.dispose())); throw e; }
  const { accepted = 0, refused = 0, failed = 0 } = o.was ?? {};
  h.batch = { by: o.by, work: o.path, left: list.map((q) => q.id), accepted, refused, failed };
  const at = new Date().toISOString();
  await enqueue(c, ...list.map((q, i) => ({ h, q, by: o.by, shot: shots[i]!, at })));
}

/** Доделать то, что прервало закрытие программы. Код снимаем заново, согласие берём прежнее. */
export async function resumeBatch(c: Ctx, h: Hero, signal: AbortSignal): Promise<void> {
  const was = h.batch;
  if (!was || was.left.length === 0) throw new Error(W.batch.over);
  free(c, h);
  await look(c, h, signal, 'later');
  signal.throwIfAborted();
  // Папку могли переместить или отключить диск: вернётся — продолжим, поэтому запись не трогаем.
  for (const s of h.sources) if (s.kind === 'folder' && !(await exists(s.path))) throw new Error(W.material.moved(s.path));
  const v = await batchOf(c, h, was.work);
  // Пока программа была закрыта, задание могли убрать, засчитать или проверить отдельно.
  const ids = was.left.filter((id) => v.ready.includes(id));
  if (v.places.length > 0 && v.place !== was.work) throw new Error(W.tasks.noCopy);
  if (ids.length === 0) throw new Error(W.batch.nothing);
  // Остальные ещё в работе, но сейчас не подходят: назовём их в итоге непроверенными, а не потеряем молча.
  const rest = was.left.filter((id) => !ids.includes(id) && h.tasks.some((q) => q.id === id && inWork(q))).length;
  await checkAll(c, h, { ids, path: was.work, by: was.by, agreed: false, was: { ...was, failed: was.failed + rest } }, signal);
}

/** Сначала снимаем ждущие, потом останавливаем идущую: иначе следующая успела бы начаться. */
export function stopAll(c: Ctx, h: Hero): void {
  unqueue(c, (w) => w.h === h && !byAgent(w), W.batch.stopped, { human: true });
  const job = current(c, h);
  if (job && !job.view.stopping) { job.view.stopping = true; job.stop.abort(); }
  c.changed();
}

export async function forgetBatch(c: Ctx, h: Hero): Promise<void> {
  if (isLive(c, h)) throw new Error(W.batch.going);
  delete h.batch;
  await c.save(h);
}
