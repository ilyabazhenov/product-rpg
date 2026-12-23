import { sep } from 'node:path';
import type { Hero, Quest, Work } from '../contract/state.ts';
import { kitOf } from '../core/checks.ts';
import { AGENT_RUNS, needs } from '../core/quest.ts';
import { isApi } from '../core/types.ts';
import { realPath } from '../platform/files.ts';
import { isGit } from '../sources/repo.ts';
import { allow, busy, type Ctx } from './context.ts';
import { lastJudge, launch } from './tasks.ts';
import { changed, placesOf, printOf } from './watch.ts';

/** Проверка тратит подписку человека, а сдаёт агент. Пределы считают запуски, а не итоги. */
const PER_DAY = 20;
const DAY_MS = 86_400_000;
/** Ответ зависит не только от кода: от GitHub и сайта продукта, от готовой сборки, которую git не видит. Он меняется и тогда, когда код прежний. */
const BEYOND: readonly string[] = ['Ц7', 'Р2', 'Р5', 'Р8', 'Р20', 'Н10', 'П1', 'Б1', 'Б7', 'Р6'];

const HUMAN = 'Попросите человека нажать «Проверить работу» в ProductRPG';

/** Сколько проверок агенты запустили за последние сутки, у всех героев. */
const today = (c: Ctx, now: number): number => [...c.heroes.values()].flatMap((h) => h.runs).filter((r) => r.agent !== undefined && now - Date.parse(r.at) < DAY_MS).length;

export function mayWork(c: Ctx): void {
  if (!c.settings.agentsSubmit) throw new Error('Человек не разрешил агентам брать и сдавать задания. Исправлять код можно и так, а взять и сдать работу человек может сам, на экране задания. Разрешение — в ProductRPG: «Настройки → Агенты → Сдавать работу на проверку»');
}

/** Взятое задание по номеру. Урок и черновик агенту не называем: в них текст человека или другого продукта. */
export function byNumber(h: Hero, id: string): Quest | undefined {
  return h.tasks.find((q) => q.id === id && !q.lesson && q.state !== 'open');
}

/** Всё, что можно сказать сразу, без похода на диск. Бросает словами для агента. */
function ready(c: Ctx, h: Hero, id: string): Quest {
  mayWork(c);
  const q = c.heroes.get(h.id) === h ? byNumber(h, id) : undefined;
  if (!q) throw new Error(`Взятого задания с таким номером у «${h.name}» нет. Номер даёт take_task`);
  if (q.state === 'done') throw new Error('Это задание уже засчитано');
  if (q.state === 'checking') throw new Error('Эту работу уже проверяют. Итог даст get_task с wait');
  if (needs(kitOf(h.type), q).tests) throw new Error(`Для этой проверки надо запускать тесты, а запуск тестов подтверждает человек в окне. ${HUMAN}`);
  if (q.stopped) throw new Error(`Человек остановил проверку этого задания, и снова запустить её может только он. ${HUMAN}`);
  if ((q.agent?.runs ?? 0) >= AGENT_RUNS) throw new Error(`Это задание агенты сдавали уже ${AGENT_RUNS} раз, больше нельзя. ${HUMAN}`);
  if (today(c, Date.now()) >= PER_DAY) throw new Error(`За сутки агенты запустили уже ${PER_DAY} проверок, больше нельзя. ${HUMAN} или сдайте завтра`);
  if ([...c.jobs.values()].some((j) => j.view.agent !== undefined)) throw new Error('Проверка работы, которую сдал агент, уже идёт. Они идут по одной: повторите, когда она закончится');
  if (busy(c, h.id)) throw new Error(`«${h.name}» сейчас занят другой работой в ProductRPG. Повторите позже`);
  return q;
}

/** Исполнителя агент не выбирает: судит прежний. Согласие на чтение кода даёт только человек. */
function judge(c: Ctx, h: Hero): NonNullable<ReturnType<typeof lastJudge>> {
  const by = lastJudge(h) ?? c.settings.last;
  if (!by) throw new Error(`Человек ещё не выбрал, кто проверяет «${h.name}». ${HUMAN}: там он выберет исполнителя`);
  // Подключение без своего названия зовут по адресу сервиса, а адрес агенту не отдаём.
  const name = isApi(by.runner) ? 'по API' : c.runnerViews.find((r) => r.id === by.runner)?.name ?? by.runner;
  if (!h.readers.includes(by.runner)) throw new Error(`Человек ещё не разрешил исполнителю ${name} читать «${h.name}». ${HUMAN}: там он даст согласие`);
  // Почему не готов, пишет сам сервис, а в его словах бывает адрес подключения: подробности остаются в окне.
  try { allow(c, h, by, false); } catch { throw new Error(`Исполнитель ${name} сейчас не готов. ${HUMAN}: там видно почему`); }
  return by;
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

/** Сдать работу. Отвечает сразу после запуска, отказ — словами, что делать дальше. */
export async function submit(c: Ctx, h: Hero, o: { id: string; place: string | undefined; here: string | null; who: string; signal: AbortSignal }): Promise<Quest> {
  const q = ready(c, h, o.id);
  if (needs(kitOf(h.type), q).judge) judge(c, h);
  const work = await placeFor(c, h, q, o.place, o.here);
  // Без git сравнить не с чем: там держит число запусков.
  if (await isGit(c.git, work.path) && !q.plan.checks.some((id) => BEYOND.includes(id))) {
    if (await changed(c, q, work) === false) throw new Error(`В «${work.label}» с начала задания ничего не изменилось. Сделали в другом месте — назовите его в place`);
    if (q.print && q.print === await printOf(c, work)) throw new Error('С прошлой проверки в коде ничего не изменилось, и ответ будет тот же. Прочитайте в get_task, что осталось, и исправьте');
  }
  // Пока смотрели на диск, задание могли убрать или проверить, а доступ — выключить.
  o.signal.throwIfAborted();
  if (ready(c, h, o.id) !== q) throw new Error('Задание изменилось, повторите');
  launch(c, h, q, work, true, needs(kitOf(h.type), q).judge ? judge(c, h) : lastJudge(h) ?? c.settings.last, o.who);
  return q;
}
