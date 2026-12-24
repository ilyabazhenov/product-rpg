import { createHash } from 'node:crypto';
import type { Hero } from '../contract/state.ts';
import { ACCEPTED, acceptedFor, DECIDED, inForce, isArguable, isPending, isSealed, isSpot, judged, KINDS, objectionTo, WAITING, type Kind, type Objection } from '../core/accepted.ts';
import { ofProgram, under } from '../core/change.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { union } from '../core/refute.ts';
import type { Answer, Flaw } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { prune, track } from './apply.ts';
import { closeBy, closedBy, reopen } from './tasks.ts';

const NOTE = 'Ваш ответ';
const WHY = 400;
/** Слова человека или агента: без ключей, невидимых символов и переносов. */
export const reasonOf = (s: string): string => hideSecrets(s.replace(/\p{Cf}/gu, '').replace(/[\p{C}\s]+/gu, ' ').trim()).slice(0, WHY);

/** Находка этого ответа, как её помнит программа: окну и агенту на слово не верим. */
export function flawIn(a: Answer | undefined, f: Pick<Flaw, 'file' | 'quote' | 'line' | 'what'>): Flaw | undefined {
  const all = a?.probe ? union(a.probe).map((x) => x.flaw) : [];
  return all.find((x) => x.file === f.file && x.quote === f.quote && x.line === f.line && x.what === f.what);
}

/** Слово человека об ответе: что изменилось, видно в истории, а задания, которым больше нечего исправлять, закрыты. `taken` — и взятые, которые ещё не проверяли. */
export function say(h: Hero, check: string, change: () => void, taken = false): void {
  const was = ofProgram(h.answers[check])?.why ?? '';
  const last = h.path.at(-1);
  let closed: ReturnType<typeof closedBy> = [];
  track(h, { note: NOTE, said: 'said', get title() { return closed[0]?.plan.title ?? ''; } }, () => { change(); closed = closedBy(h, check, taken); });
  prune(h);
  const step = h.path.at(-1);
  for (const q of closed) closeBy(q, step && step !== last ? step.at : new Date().toISOString());
  reopen(h, check);
  // Не засчитали из-за этого ответа — и причина теперь другая.
  const now = ofProgram(h.answers[check])?.why ?? '';
  if (was && now && was !== now) for (const q of h.tasks) if (q.state === 'failed' && q.reason && q.plan.checks.includes(check)) q.reason = q.reason.split(was).join(now);
}

/** Время записи — ещё и её номер у этого героя: двух одинаковых не бывает. */
function stamp(list: readonly { at: string }[] | undefined): string {
  let at = Date.now();
  while (list?.some((x) => x.at === new Date(at).toISOString())) at += 1;
  return new Date(at).toISOString();
}
/** Что человек решил об этом месте, помним и для возражений: повторно о нём не спросят. */
function settle(h: Hero, check: string, f: Flaw, decided: 'yes' | 'no'): void {
  for (const o of h.objections ?? []) if (o.check === check && o.flaw && isSpot(o.flaw, f)) o.decided = decided;
  const old = (h.objections ?? []).filter((o) => !isPending(o));
  if (old.length > DECIDED) h.objections = h.objections!.filter((o) => !old.slice(0, -DECIDED).includes(o));
}

/** Пересчитать ответ программы по нынешнему списку принятого. Слово человека, если оно есть, остаётся сверху. */
function recount(h: Hero, check: string): void {
  const a = h.answers[check]!;
  const k = kitOf(h.type).get(check);
  h.answers[check] = a.judge.by === 'user' && a.before ? under(a, judged(a.before, h.accepted, k)) : judged(a, h.accepted, k);
}

export function acceptFlaw(h: Hero, check: string, asked: Flaw, kind: Kind, why: string, agent?: string): void {
  const a = ofProgram(h.answers[check]);
  const flaw = flawIn(a, asked);
  const said = reasonOf(why);
  if (!a || !flaw) throw new Error('Этой находки уже нет');
  if (!KINDS.includes(kind) || !said) throw new Error('Напишите, почему эту находку не нужно исправлять');
  if (isSealed(flaw)) throw new Error('В этой строке секрет: принять такую находку нельзя. Можно не согласиться с ответом целиком');
  const mine = acceptedFor(a, h.accepted);
  if (mine.some((x) => isSpot(x.flaw, flaw))) return;
  if ((h.accepted?.length ?? 0) >= ACCEPTED) throw new Error(`Принятых находок уже ${ACCEPTED}: верните ненужные`);
  say(h, check, () => {
    // Приняли заново после смены условий: прежняя запись больше ни на что не влияет.
    const old = (h.accepted ?? []).filter((x) => x.check !== check || x.version === a.checkVersion || !isSpot(x.flaw, flaw));
    h.accepted = [...old, { check, version: a.checkVersion, flaw: structuredClone(flaw), kind, why: said, at: stamp(h.accepted), ...(agent ? { agent } : {}) }];
    recount(h, check);
    settle(h, check, flaw, 'yes');
  }, true);
  // Для агента это тоже изменение: сдать работу снова можно и с прежним кодом.
  for (const q of h.tasks) if (q.plan.checks.includes(check)) delete q.print;
}

/** Вернуть находку: она снова в силе. `at` — когда её приняли. */
export function returnFlaw(h: Hero, check: string, at: string): void {
  const x = h.accepted?.find((y) => y.check === check && y.at === at);
  if (!x) return;
  const drop = (): void => { h.accepted = h.accepted!.filter((y) => y !== x); if (h.accepted.length === 0) delete h.accepted; };
  settle(h, check, x.flaw, 'no');
  if (!h.answers[check]) { drop(); return; }
  say(h, check, () => { drop(); recount(h, check); });
}

/** Ключ находки для агента. Считаем, а не храним: сменилась цитата — это уже другая находка. */
export function keyOf(check: string, f: Flaw, all: readonly Flaw[]): string {
  const twin = all.some((x) => x !== f && x.file === f.file && x.quote === f.quote);
  return `${check}-${createHash('sha256').update([f.file, f.quote, ...(twin ? [String(f.line)] : [])].join('\0')).digest('hex').slice(0, 8)}`;
}

/** Возражение агента. Само ничего не меняет: находка в силе, пока человек не согласился. Отказ — словами для агента. */
export function objectTo(h: Hero, o: { key: string; kind: Kind; why: string; who: string }): Objection {
  const key = o.key.trim();
  const id = key.replace(/-[0-9a-f]{8}$/, '');
  const c = kitFor(h).get(id);
  const a = h.answers[id];
  const gone = 'Такой находки уже нет, возьмите свежий текст задания: get_task';
  if (!c || c.by === 'owner' || !a || a.judge.by === 'owner') throw new Error(gone);
  if (a.judge.by === 'user') throw new Error('На эту проверку человек ответил сам, его слово последнее');
  if (a.judge.by !== 'model') throw new Error('Этот ответ программа посчитала сама, по фактам: возразить можно только на слова проверяющей модели');
  const flaws = a.probe?.flaws ?? [];
  const flaw = key === id ? null : flaws.find((f) => keyOf(id, f, flaws) === key);
  if (flaw === undefined && a.probe?.minor?.some((f) => [[], [...a.probe!.flaws, ...a.probe!.minor!]].some((all) => keyOf(id, f, all) === key))) throw new Error('Это мелочь: исправлять её не нужно, и возражать не на что');
  if (!isArguable(a) || flaw === undefined) throw new Error(gone);
  if (flaw === null && flaws.length > 0) throw new Error(`Возражайте на отдельные находки, их ключи есть в get_task: ${flaws.slice(0, 5).map((f) => keyOf(id, f, flaws)).join(', ')}`);
  if (flaw && isSealed(flaw)) throw new Error('В этой строке секрет: принять такую находку нельзя, уберите его из кода');
  const was = objectionTo(h, a, flaw);
  if (was) throw new Error(isPending(was) ? 'На это уже возразили, человек ещё не ответил' : 'Человек решил: исправить. Повторно возразить на это нельзя');
  const why = reasonOf(o.why);
  if (!why) throw new Error('Напишите в why, почему это не нужно исправлять');
  if ((h.objections ?? []).filter(isPending).length >= WAITING) throw new Error(`Без ответа человека уже ${WAITING} возражений, больше не принимаем`);
  const said: Objection = { check: id, version: a.checkVersion, flaw: flaw && structuredClone(flaw), kind: o.kind, why, at: stamp(h.objections), agent: o.who };
  h.objections = [...(h.objections ?? []), said];
  return said;
}

/** Ответ человека на возражение. Согласился — находка принята с его слов. На весь ответ «да» здесь нет: правильный ответ человек выбирает сам. */
export function decide(h: Hero, check: string, at: string, agree: boolean): void {
  const o = h.objections?.find((x) => x.check === check && x.at === at && isPending(x));
  if (!o) throw new Error('Этого возражения уже нет');
  if (!agree) { o.decided = 'no'; if (o.flaw) settle(h, check, o.flaw, 'no'); return; }
  const flaw = o.flaw && inForce(ofProgram(h.answers[check]), o.flaw);
  if (!flaw) throw new Error('Выберите свой ответ в «Не согласен»');
  acceptFlaw(h, check, flaw, o.kind, o.why, o.agent);
  o.decided = 'yes';
}
