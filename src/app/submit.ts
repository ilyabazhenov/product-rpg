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
import { enqueue, HUMAN, inLine, judge, QUEUE } from './queue.ts';
import { shoot } from './shot.ts';
import { changed, placesOf, printOf, sinceAnswer } from './watch.ts';

/** Проверка тратит подписку человека, а сдаёт агент. Суточный предел (`agentsPerDay`, его выбирает человек) считает запуски, а не итоги: сорвавшийся тоже стоил денег. Предел задания (`AGENT_RUNS`) — только проверки, дошедшие до конца: наш сбой попытки не стоит. */
const DAY_MS = 86_400_000;
/** Ответ зависит не только от кода: от GitHub и сайта продукта, от готовой сборки, которую git не видит. Он меняется и тогда, когда код прежний. */
const BEYOND: readonly string[] = ['Ц7', 'Р2', 'Р5', 'Р8', 'Р20', 'Н10', 'П1', 'Б1', 'Б7', 'Р6'];

/** Готовая сборка лежит вне git и в снимок не входит. */
export const BY_BUILD: readonly string[] = ['Б1', 'П1', 'Р6', 'Р8', 'Т6'];

/** Сколько проверок агенты запустили за последние сутки, у всех героев. Ждущие — тоже будущие запуски. */
const today = (c: Ctx, now: number): number => [...c.heroes.values()].flatMap((h) => h.runs).filter((r) => r.agent !== undefined && now - Date.parse(r.at) < DAY_MS).length + c.queue.length;

export function mayWork(c: Ctx): void {
  if (!c.settings.agentsSubmit) throw new Error('Человек не разрешил агентам брать и сдавать задания. Исправлять код можно и так, а взять и сдать работу человек может сам, на экране задания. Разрешение — в ProductRPG: «Настройки → Агенты → Сдавать работу на проверку»');
}

/** Взятое задание по номеру. Урок и черновик агенту не называем: в них текст человека или другого продукта. */
export function byNumber(h: Hero, id: string): Quest | undefined {
  return h.tasks.find((q) => q.id === id && !q.lesson && q.state !== 'open');
}

/** Почему этого задания агенту не закрыть, что бы он ни исправил. null — закрыть можно. */
export function closedTo(h: Hero, q: { plan: { checks: readonly string[] }; places?: Quest['places'] }): string | null {
  const kit = kitFor(h);
  if (h.objections?.some((o) => isPending(o) && q.plan.checks.includes(o.check) && (!o.flaw || !q.places?.[o.check]?.length || q.places[o.check]!.some((p) => samePlace(p, o.flaw!))))) return 'Сначала человек ответит на возражение: до этого находка в силе. Сдавать пока не нужно, решение покажет get_task';
  const [owner, release] = [forOwner(kit, h), forRelease(kit, h)];
  // Места названы, когда задание брали: их исправление мы проверим и без чатов.
  if (q.plan.checks.some((id) => owner.includes(id) && !(q.places?.[id]?.length))) return 'Это подтверждает человек: по коду ответа не видно, нужны чаты, а их чтение не разрешено. Исправлять здесь нечего, сдавать работу не нужно';
  if (q.plan.checks.some((id) => release.includes(id))) return 'Это задание ждёт первого выпуска продукта: пока нечего скачать, обновить или откатить. Сдавать работу не нужно';
  return null;
}

/** Всё, что можно сказать сразу, без похода на диск. Бросает словами для агента. */
function ready(c: Ctx, h: Hero, id: string): Quest {
  mayWork(c);
  const q = c.heroes.get(h.id) === h ? byNumber(h, id) : undefined;
  if (!q) throw new Error(`Взятого задания с таким номером у «${h.name}» нет. Номер даёт take_task`);
  if (q.state === 'done') throw new Error('Это задание уже засчитано');
  if (q.state === 'checking') throw new Error('Эту работу уже проверяют. Итог даст get_task с wait');
  const no = closedTo(h, q);
  if (no) throw new Error(no);
  if (needs(kitOf(h.type), q).tests) throw new Error(`Для этой проверки надо запускать тесты, а запуск тестов подтверждает человек в окне. ${HUMAN}`);
  if (q.stopped) throw new Error(`Человек остановил проверку этого задания, и снова запустить её может только он. ${HUMAN}`);
  if ((q.agent?.runs ?? 0) >= AGENT_RUNS) throw new Error(`Это задание агенты сдавали уже ${AGENT_RUNS} раз, больше нельзя. ${HUMAN}`);
  if ((q.agent?.faults ?? 0) >= AGENT_FAULTS) throw new Error(`Проверка этого задания сорвалась ${AGENT_FAULTS} раза подряд, и дело не в вашей работе. ${HUMAN}: там можно выбрать другую модель`);
  const most = c.settings.agentsPerDay;
  if (most !== null && today(c, Date.now()) >= most) throw new Error(`Предел — ${most} проверок от агентов за сутки, и он исчерпан. ${HUMAN} или сдайте завтра`);
  if (inLine(c) >= QUEUE) throw new Error(`Проверки ждёт уже ${QUEUE} работ, больше не принимаем. Повторите, когда закончится хотя бы одна: get_task с wait`);
  // Оценка или испытание человека важнее: их ответы новее нашего снимка.
  const job = busy(c, h.id);
  if (job && job.view.kind !== 'recheck') throw new Error(`«${h.name}» сейчас занят другой работой в ProductRPG. Повторите позже`);
  return q;
}

const names = (list: readonly Work[]): string => list.map((w) => `«${w.label}»`).join(', ');

/** Где сделана работа: место назвали, агент запущен в нём, или оно одно. `here` — папка агента. */
async function placeFor(c: Ctx, h: Hero, q: Quest, asked: string | undefined, here: string | null): Promise<Work> {
  const all = await placesOf(c, h);
  if (all.length === 0) throw new Error(`Папки «${h.name}» на этом Mac сейчас нет. ${HUMAN}`);
  if (asked !== undefined) {
    const name = asked.trim().replace(/^«(.*)»$/, '$1').toLowerCase();
    const found = all.filter((w) => w.label.toLowerCase() === name);
    if (found.length > 1) throw new Error(`Мест с таким названием несколько. ${HUMAN}: там видно, где что лежит`);
    if (!found[0]) throw new Error(`Такого места у «${h.name}» нет. Есть: ${names(all)}`);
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
  if (!near || touched.some((w) => w !== near)) throw new Error(`Назовите в place, где сделана работа. ${touched.length > 0 ? `Изменения с начала задания видны здесь: ${names(touched)}` : `Есть места: ${names(all)}`}`);
  return near;
}

/** Откуда у героя код. Размер и время загрузки меняет и сама проверка. */
const whereFrom = (h: Hero): string => JSON.stringify(h.sources.map((s) => [s.id, s.kind, ...(s.kind === 'folder' ? [s.path] : [s.repo, s.branch])]));

/** Сдать работу. Код снимаем сразу, проверяем по очереди. Отвечает, не дожидаясь итога, отказ — словами, что делать дальше. */
export async function submit(c: Ctx, h: Hero, o: { id: string; place: string | undefined; here: string | null; who: string; signal: AbortSignal }): Promise<Quest> {
  const q = ready(c, h, o.id);
  if (needs(kitOf(h.type), q).judge) judge(c, h);
  const from = whereFrom(h);
  const work = await placeFor(c, h, q, o.place, o.here);
  // Без git сравнить не с чем: там держит число запусков.
  if (await isGit(c.git, work.path) && !q.plan.checks.some((id) => BEYOND.includes(id))) {
    if (q.print && q.print === await printOf(c, work)) throw new Error('С прошлой проверки в коде ничего не изменилось, и ответ будет тот же. Прочитайте в get_task, что осталось, и исправьте');
    // Человек принял находку уже после того, как задание взяли: с тем же кодом ответ может стать другим.
    const ruled = !q.print && (h.accepted ?? []).some((x) => q.plan.checks.includes(x.check) && Date.parse(x.at) >= Date.parse(q.begunAt ?? q.openedAt ?? ''));
    if (!ruled && await changed(c, q, work) === false && await sinceAnswer(c, h, q, work) === false) throw new Error(`В «${work.label}» с начала задания ничего не изменилось${q.left === undefined ? ', и оценка дана по этому же коду' : ''}. Сделали в другом месте — назовите его в place`);
  }
  // Пока смотрели на диск, задание могли убрать или проверить, а доступ — выключить.
  o.signal.throwIfAborted();
  if (ready(c, h, o.id) !== q || whereFrom(h) !== from) throw new Error('Задание изменилось, повторите');
  const shot = await shoot(c, h, q, work, o.signal, true);
  try {
    // Снимок большого проекта — это секунды: за них могло измениться то же самое.
    o.signal.throwIfAborted();
    if (ready(c, h, o.id) !== q || whereFrom(h) !== from) throw new Error('Задание изменилось, повторите');
    if (needs(kitOf(h.type), q).judge) judge(c, h);
  } catch (e) { await shot.frozen.dispose(); throw e; }
  await enqueue(c, { h, q, who: o.who, shot });
  return q;
}
