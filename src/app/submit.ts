import { sep } from 'node:path';
import type { Hero, Quest, Work } from '../contract/state.ts';
import { isPending } from '../core/accepted.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { forOwner, forRelease } from '../core/held.ts';
import { AGENT_FAULTS, AGENT_RUNS, needs } from '../core/quest.ts';
import { samePlace } from '../core/refute.ts';
import { realPath } from '../platform/files.ts';
import { isGit } from '../sources/repo.ts';
import { busy, type Ctx } from './context.ts';
import { byAgent, enqueue, inLine, judge, QUEUE } from './queue.ts';
import { shoot } from './shot.ts';
import { changed, placesOf, printOf, sinceAnswer } from './watch.ts';
import { W } from './words/index.ts';

/** Проверка тратит подписку человека, а сдаёт агент. Суточный предел (`agentsPerDay`, его выбирает человек) считает запуски, а не итоги: сорвавшийся тоже стоил денег. Предел задания (`AGENT_RUNS`) — только проверки, дошедшие до конца: наш сбой попытки не стоит. */
const DAY_MS = 86_400_000;
/** Ответ зависит не только от кода: от GitHub и сайта продукта, от готовой сборки, которую git не видит. Он меняется и тогда, когда код прежний. */
const BEYOND: readonly string[] = ['Ц7', 'Р2', 'Р5', 'Р8', 'Р11', 'Р20', 'Н10', 'П1', 'Б1', 'Б7', 'Р6'];

/** Готовая сборка лежит вне git и в снимок не входит. */
export const BY_BUILD: readonly string[] = ['Б1', 'П1', 'Р6', 'Р8', 'Т6'];

/** Сколько проверок агенты запустили за последние сутки, у всех героев. Ждущие — тоже будущие запуски. */
const today = (c: Ctx, now: number): number => [...c.heroes.values()].flatMap((h) => h.runs).filter((r) => r.agent !== undefined && now - Date.parse(r.at) < DAY_MS).length + c.queue.filter(byAgent).length;

export function mayWork(c: Ctx): void {
  if (!c.settings.agentsSubmit) throw new Error(W.submit.forbidden);
}

/** Взятое задание по номеру. Урок и черновик агенту не называем: в них текст человека или другого продукта. */
export function byNumber(h: Hero, id: string): Quest | undefined {
  return h.tasks.find((q) => q.id === id && !q.lesson && q.state !== 'open');
}

/** Почему задание не закрыть одной проверкой кода: ждёт решения человека, его слова или выпуска. */
export function heldBy(h: Hero, q: { plan: { checks: readonly string[] }; places?: Quest['places'] }): 'pending' | 'byHuman' | 'unreleased' | null {
  const kit = kitFor(h);
  if (h.objections?.some((o) => isPending(o) && q.plan.checks.includes(o.check) && (!o.flaw || !q.places?.[o.check]?.length || q.places[o.check]!.some((p) => samePlace(p, o.flaw!))))) return 'pending';
  const [owner, release] = [forOwner(kit, h), forRelease(kit, h)];
  // Места названы, когда задание брали: их исправление мы проверим и без чатов.
  if (q.plan.checks.some((id) => owner.includes(id) && !(q.places?.[id]?.length))) return 'byHuman';
  if (q.plan.checks.some((id) => release.includes(id))) return 'unreleased';
  return null;
}
/** То же словами для агента. null — закрыть можно. */
export function closedTo(h: Hero, q: Parameters<typeof heldBy>[1]): string | null { const why = heldBy(h, q); return why && W.submit[why]; }

/** Проверять нечего: `same` — код тот же, что проверяли в прошлый раз, `idle` — его не меняли и до этого. Без git сравнить не с чем. */
export async function untouched(c: Ctx, h: Hero, q: Quest, work: Work): Promise<'same' | 'idle' | null> {
  if (!(await isGit(c.git, work.path)) || q.plan.checks.some((id) => BEYOND.includes(id))) return null;
  if (q.print && q.print === await printOf(c, work)) return 'same';
  // Человек принял находку уже после того, как задание взяли: с тем же кодом ответ может стать другим.
  const ruled = !q.print && (h.accepted ?? []).some((x) => q.plan.checks.includes(x.check) && Date.parse(x.at) >= Date.parse(q.begunAt ?? q.openedAt ?? ''));
  return !ruled && await changed(c, q, work) === false && await sinceAnswer(c, h, q, work) === false ? 'idle' : null;
}

/** Всё, что можно сказать сразу, без похода на диск. Бросает словами для агента. */
function ready(c: Ctx, h: Hero, id: string): Quest {
  mayWork(c);
  const q = c.heroes.get(h.id) === h ? byNumber(h, id) : undefined;
  if (!q) throw new Error(W.submit.noTask(h.name));
  if (q.state === 'done') throw new Error(W.submit.done);
  if (q.state === 'checking') throw new Error(W.submit.checking);
  const no = closedTo(h, q);
  if (no) throw new Error(no);
  if (needs(kitOf(h.type), q).tests) throw new Error(W.submit.tests);
  if (q.stopped) throw new Error(W.submit.stopped);
  if ((q.agent?.runs ?? 0) >= AGENT_RUNS) throw new Error(W.submit.runs(AGENT_RUNS));
  if ((q.agent?.faults ?? 0) >= AGENT_FAULTS) throw new Error(W.submit.faults(AGENT_FAULTS));
  const most = c.settings.agentsPerDay;
  if (most !== null && today(c, Date.now()) >= most) throw new Error(W.submit.day(most));
  if (inLine(c) >= QUEUE) throw new Error(W.submit.queue(QUEUE));
  // Оценка или испытание человека важнее: их ответы новее нашего снимка.
  const job = busy(c, h.id);
  if (job && job.view.kind !== 'recheck') throw new Error(W.submit.busy(h.name));
  return q;
}

const names = (list: readonly Work[]): string => list.map((w) => W.submit.place(w.label)).join(', ');

/** Где сделана работа: место назвали, агент запущен в нём, или оно одно. `here` — папка агента. */
async function placeFor(c: Ctx, h: Hero, q: Quest, asked: string | undefined, here: string | null): Promise<Work> {
  const all = await placesOf(c, h);
  if (all.length === 0) throw new Error(W.submit.noFolder(h.name));
  if (asked !== undefined) {
    const name = asked.trim().replace(/^[«“"](.*)[»”"]$/, '$1').toLowerCase();
    const found = all.filter((w) => w.label.toLowerCase() === name);
    if (found.length > 1) throw new Error(W.submit.twins);
    if (!found[0]) throw new Error(W.submit.noPlace(h.name, names(all)));
    return found[0];
  }
  const real = await Promise.all(all.map((w) => realPath(w.path)));
  // Рабочая копия бывает внутри папки продукта: ближе к агенту — она.
  const near = all.map((w, i) => ({ w, dir: real[i] })).filter(({ dir }) => dir && here && (here === dir || here.startsWith(dir.endsWith(sep) ? dir : dir + sep))).sort((a, b) => b.dir!.length - a.dir!.length)[0]?.w;
  if (near?.kind === 'worktree' || all.length === 1) return near ?? all[0]!;
  // Чат запускают в папке продукта, а рабочую копию для задания он делает сам.
  const touched: Work[] = [];
  // По одному: копий бывает два десятка, а каждая — это несколько запусков git.
  for (const w of all) if (await changed(c, q, w) !== false) touched.push(w);
  if (!near || touched.some((w) => w !== near)) throw new Error(touched.length > 0 ? W.submit.touched(names(touched)) : W.submit.choose(names(all)));
  return near;
}

/** Откуда у героя код. Размер и время загрузки меняет и сама проверка. */
export const whereFrom = (h: Hero): string => JSON.stringify(h.sources.map((s) => [s.id, s.kind, ...(s.kind === 'folder' ? [s.path] : [s.repo, s.branch])]));

/** Сдать работу. Код снимаем сразу, проверяем по очереди. Отвечает, не дожидаясь итога, отказ — словами, что делать дальше. */
export async function submit(c: Ctx, h: Hero, o: { id: string; place: string | undefined; here: string | null; who: string; signal: AbortSignal }): Promise<Quest> {
  const q = ready(c, h, o.id);
  if (needs(kitOf(h.type), q).judge) judge(c, h);
  const from = whereFrom(h);
  const work = await placeFor(c, h, q, o.place, o.here);
  // Без git сравнить не с чем: там держит число запусков.
  const still = await untouched(c, h, q, work);
  if (still) throw new Error(still === 'same' ? W.submit.same : W.submit.idle(work.label, q.left === undefined));
  // Пока смотрели на диск, задание могли убрать или проверить, а доступ — выключить.
  o.signal.throwIfAborted();
  if (ready(c, h, o.id) !== q || whereFrom(h) !== from) throw new Error(W.submit.changed);
  const shot = await shoot(c, h, q, work, o.signal, true);
  try {
    // Снимок большого проекта — это секунды: за них могло измениться то же самое.
    o.signal.throwIfAborted();
    if (ready(c, h, o.id) !== q || whereFrom(h) !== from) throw new Error(W.submit.changed);
    if (needs(kitOf(h.type), q).judge) judge(c, h);
  } catch (e) { await shot.frozen.dispose(); throw e; }
  await enqueue(c, { h, q, who: o.who, shot, at: new Date().toISOString() });
  return q;
}
