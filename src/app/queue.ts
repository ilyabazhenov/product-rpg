import type { Effort, Fault, Hero, Quest } from '../contract/state.ts';
import { kitOf } from '../core/checks.ts';
import { needs } from '../core/quest.ts';
import { isApi } from '../core/types.ts';
import { allow, busy, message, type Ctx, type Running } from './context.ts';
import type { Shot } from './shot.ts';
import { enroll, lastJudge, launch, release } from './tasks.ts';

/** Сколько сданного агентами ждёт вместе с тем, что проверяют: каждая сдача — копия проекта на диске. */
export const QUEUE = 5;
/** Сданная работа, до которой ещё не дошли. Живёт в памяти: закрыли программу — задание вернётся в работу. */
export interface Waiting { h: Hero; q: Quest; who: string; shot: Shot }

export const HUMAN = 'Попросите человека нажать «Проверить работу» в ProductRPG';
/** Сбои, которые от проекта не зависят. Настройку сервис отклоняет и за размер проекта: там ждущих не трогаем. */
const DRY: readonly Fault[] = ['limit', 'login', 'missing', 'old'];
/** По API лимит и доступ бывают у каждой модели свои. */
const sameJudge = (a: Effort | null, b: Effort): boolean => a?.runner === b.runner && (!isApi(b.runner) || a.model === b.model);
const running = (c: Ctx): boolean => [...c.jobs.values()].some((j) => j.view.agent !== undefined);
/** Сколько сдач уже приняли и не закончили. */
export const inLine = (c: Ctx): number => c.queue.length + Number(running(c));
export const placeOf = (c: Ctx, q: Pick<Quest, 'id'>): number => c.queue.findIndex((w) => w.q.id === q.id) + 1;

/** Исполнителя агент не выбирает: судит прежний. Согласие на чтение кода даёт только человек. */
export function judge(c: Ctx, h: Hero): Effort {
  const by = lastJudge(h) ?? c.settings.last;
  if (!by) throw new Error(`Человек ещё не выбрал, кто проверяет «${h.name}». ${HUMAN}: там он выберет исполнителя`);
  // Подключение без своего названия зовут по адресу сервиса, а адрес агенту не отдаём.
  const name = isApi(by.runner) ? 'по API' : c.runnerViews.find((r) => r.id === by.runner)?.name ?? by.runner;
  if (!h.readers.includes(by.runner)) throw new Error(`Человек ещё не разрешил исполнителю ${name} читать «${h.name}». ${HUMAN}: там он даст согласие`);
  // Почему не готов, пишет сам сервис, а в его словах бывает адрес подключения: подробности остаются в окне.
  try { allow(c, h, by, false); } catch { throw new Error(`Исполнитель ${name} сейчас не готов. ${HUMAN}: там видно почему`); }
  return by;
}
export const judgeFor = (c: Ctx, h: Hero, q: Quest): Effort | null => (needs(kitOf(h.type), q).judge ? judge(c, h) : lastJudge(h) ?? c.settings.last);

/** Принять сделанное. Свободно — проверка начинается сразу. */
export async function enqueue(c: Ctx, w: Waiting): Promise<void> {
  enroll(w.q, w.who);
  c.queue.push(w);
  pump(c);
  c.changed();
  await c.save(w.h);
}

/** Пока работа ждала, человек мог всё поменять: убрать задание, забрать разрешение или согласие, сменить папку. null — можно проверять. */
function refusal(c: Ctx, { h, q, shot }: Waiting): string | null {
  if (c.heroes.get(h.id) !== h || !h.tasks.includes(q) || q.state !== 'checking') return 'Задание изменилось';
  if (!c.settings.agentsSubmit) return 'Сдавать работу агентам больше не разрешено';
  if (shot.work && !h.sources.some((s) => s.id === shot.work!.sourceId)) return 'Папку героя сменили';
  try { judgeFor(c, h, q); return null; } catch (e) { return message(e); }
}

/** Начать следующую проверку, если есть кого и ничего не идёт. Герой занят человеком — его задания ждут, остальные идут дальше. */
export function pump(c: Ctx, ended?: Running): void {
  // Исполнитель сейчас не отвечает никому: каждая следующая проверка сорвалась бы так же, а запуск за сутки заняла бы.
  const { fault, by } = ended?.failed ?? {};
  if (fault && by && DRY.includes(fault)) unqueue(c, (w) => { try { return sameJudge(judgeFor(c, w.h, w.q), by); } catch { return true; } }, 'Исполнитель сейчас не отвечает: на нём сорвалась проверка перед этой', false, fault);
  while (!running(c)) {
    const w = c.queue.find((x) => !busy(c, x.h.id));
    if (!w) return;
    const no = refusal(c, w);
    if (no !== null) { unqueue(c, (x) => x === w, no); continue; }
    c.queue = c.queue.filter((x) => x !== w);
    launch(c, w.h, w.q, w.shot.work, true, judgeFor(c, w.h, w.q), w.who, w.shot);
  }
}

/** Снять из очереди: попытку возвращаем, до модели не дошло. `human` — так решил человек, и дальше сдаёт тоже он. */
export function unqueue(c: Ctx, which: (w: Waiting) => boolean, why: string, human = false, fault?: Fault): void {
  const out = c.queue.filter(which);
  if (out.length === 0) return;
  c.queue = c.queue.filter((w) => !out.includes(w));
  for (const w of out) {
    if (w.q.state === 'checking') release(w.q, why, human, fault);
    void w.shot.frozen.dispose().catch((e: unknown) => console.error(message(e)));
    if (c.heroes.get(w.h.id) === w.h) void c.save(w.h);
  }
  c.changed();
}
