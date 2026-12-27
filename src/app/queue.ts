import type { Effort, Fault, Hero, Quest } from '../contract/state.ts';
import { kitOf } from '../core/checks.ts';
import { mayRead } from '../core/consent.ts';
import { needs } from '../core/quest.ts';
import { isApi } from '../core/types.ts';
import { allow, busy, message, type Ctx, type Running } from './context.ts';
import type { Shot } from './shot.ts';
import { enroll, lastJudge, launch, release, renew } from './tasks.ts';
import { W } from './words/index.ts';

/** Сколько сданного агентами ждёт вместе с тем, что проверяют: каждая сдача — копия проекта на диске. */
export const QUEUE = 5;
/** Работа, до которой ещё не дошли. Живёт в памяти: закрыли программу — задание вернётся в работу. `who` — сдал агент; без него её поставил человек, и модель `by` выбрал он. */
export interface Waiting { h: Hero; q: Quest; who?: string; by?: Effort | null; shot: Shot; /** Когда сняли код. */ at: string }
export const byAgent = (w: Waiting): boolean => w.who !== undefined;

/** Сбои, которые от проекта не зависят. Настройку сервис отклоняет и за размер проекта: там ждущих не трогаем. */
const DRY: readonly Fault[] = ['limit', 'login', 'missing', 'old'];
/** По API лимит и доступ бывают у каждой модели свои. */
const sameJudge = (a: Effort | null, b: Effort): boolean => a?.runner === b.runner && (!isApi(b.runner) || a.model === b.model);
const running = (c: Ctx): boolean => [...c.jobs.values()].some((j) => j.queued);
/** Сколько сдач агентов уже приняли и не закончили. */
export const inLine = (c: Ctx): number => c.queue.filter(byAgent).length + Number([...c.jobs.values()].some((j) => j.view.agent !== undefined));
export const shotAt = (c: Ctx, q: Pick<Quest, 'id'>): string | undefined => c.queue.find((w) => w.q.id === q.id)?.at;
export const placeOf = (c: Ctx, q: Pick<Quest, 'id'>): number => c.queue.findIndex((w) => w.q.id === q.id) + 1;

/** Исполнителя агент не выбирает: судит прежний. Согласие на чтение кода даёт только человек. */
export function judge(c: Ctx, h: Hero): Effort {
  const by = lastJudge(h) ?? c.settings.last;
  if (!by) throw new Error(W.queue.noJudge(h.name));
  // Подключение без своего названия зовут по адресу сервиса, а адрес агенту не отдаём.
  const name = isApi(by.runner) ? W.queue.byApi : c.runnerViews.find((r) => r.id === by.runner)?.name ?? by.runner;
  if (!mayRead(h, by.runner)) throw new Error(W.queue.noConsent(name, h.name));
  // Почему не готов, пишет сам сервис, а в его словах бывает адрес подключения: подробности остаются в окне.
  try { allow(c, h, by, false); } catch { throw new Error(W.queue.notReady(name)); }
  return by;
}
export const judgeFor = (c: Ctx, h: Hero, q: Quest): Effort | null => (needs(kitOf(h.type), q).judge ? judge(c, h) : lastJudge(h) ?? c.settings.last);

/** Чем проверять эту работу. Модель, которую выбрал человек, ни на какую другую не меняем. */
function judgeOf(c: Ctx, w: Waiting): Effort | null {
  if (byAgent(w)) return judgeFor(c, w.h, w.q);
  if (!needs(kitOf(w.h.type), w.q).judge) return w.by ?? null;
  if (!w.by) throw new Error(W.tasks.judge);
  allow(c, w.h, w.by, false);
  return w.by;
}

/** Принять сделанное одним героем. Свободно — проверка начинается сразу. */
export async function enqueue(c: Ctx, ...list: Waiting[]): Promise<void> {
  for (const w of list) if (w.who !== undefined) enroll(w.q, w.who); else renew(w.q);
  c.queue.push(...list);
  pump(c);
  c.changed();
  for (const h of new Set(list.map((w) => w.h))) await c.save(h);
}

/** Пока работа ждала, человек мог всё поменять: убрать задание, забрать разрешение или согласие, сменить папку. null — можно проверять. */
function refusal(c: Ctx, w: Waiting): string | null {
  const { h, q, shot } = w;
  if (c.heroes.get(h.id) !== h || !h.tasks.includes(q) || q.state !== 'checking') return W.queue.changed;
  if (byAgent(w) && !c.settings.agentsSubmit) return W.queue.forbidden;
  if (shot.work && !h.sources.some((s) => s.id === shot.work!.sourceId)) return W.queue.moved;
  try { judgeOf(c, w); return null; } catch (e) { return message(e); }
}

/** Задание ушло из общей проверки. `how` — чем кончилось; null — его сняли, и в итог оно не входит. */
function leave(h: Hero, id: string | null, how: 'accepted' | 'refused' | 'failed' | null): boolean {
  const b = h.batch;
  if (!b || id === null || !b.left.includes(id)) return false;
  b.left = b.left.filter((x) => x !== id);
  if (how) b[how] += 1;
  if (b.left.length + b.accepted + b.refused + b.failed === 0) delete h.batch;
  return true;
}
function count(c: Ctx, { view: j, queued }: Running): void {
  const h = c.heroes.get(j.heroId);
  if (j.kind !== 'recheck' || !h) return;
  const state = h.tasks.find((q) => q.id === j.quest)?.state;
  const how = state === 'done' ? 'accepted' : state === 'failed' ? 'refused' : null;
  // После прерванной общей проверки задание могли проверить отдельно или сдать агентом: итог тот же, а сбой его из остатка не убирает.
  if (how === null && (!queued || j.agent !== undefined)) return;
  if (leave(h, j.quest, how ?? (j.stopping ? null : 'failed'))) void c.save(h);
}

/** Начать следующую проверку, если есть кого и ничего не идёт. Герой занят человеком — его задания ждут, остальные идут дальше. */
export function pump(c: Ctx, ended?: Running): void {
  // Исполнитель сейчас не отвечает никому: каждая следующая проверка сорвалась бы так же, а запуск за сутки заняла бы.
  if (ended) count(c, ended);
  const { fault, by } = ended?.failed ?? {};
  const dry = (w: Waiting): boolean => {
    if (!byAgent(w) && !needs(kitOf(w.h.type), w.q).judge) return false;
    try { return sameJudge(judgeOf(c, w), by!); } catch { return true; }
  };
  if (fault && by && DRY.includes(fault)) unqueue(c, dry, W.queue.silent, { fault });
  while (!running(c)) {
    const w = c.queue.find((x) => !busy(c, x.h.id));
    if (!w) return;
    const no = refusal(c, w);
    if (no !== null) { unqueue(c, (x) => x === w, no); continue; }
    c.queue = c.queue.filter((x) => x !== w);
    launch(c, w.h, w.q, w.shot.work, true, judgeOf(c, w), w.who, w.shot);
  }
}

/** Снять из очереди: попытку возвращаем, до модели не дошло. `human` — так решил человек, и дальше сдаёт тоже он. */
export function unqueue(c: Ctx, which: (w: Waiting) => boolean, why: string, { human = false, fault, later = false }: { human?: boolean; fault?: Fault; /** Программу закрывают или героя удаляют: общую проверку потом предложим продолжить. */ later?: boolean } = {}): void {
  const out = c.queue.filter(which);
  if (out.length === 0) return;
  c.queue = c.queue.filter((w) => !out.includes(w));
  for (const w of out) {
    if (w.q.state === 'checking') release(w.q, why, human, fault);
    if (!byAgent(w) && !later) leave(w.h, w.q.id, human ? null : 'failed');
    void w.shot.frozen.dispose().catch((e: unknown) => console.error(message(e)));
    if (c.heroes.get(w.h.id) === w.h) void c.save(w.h);
  }
  c.changed();
}
