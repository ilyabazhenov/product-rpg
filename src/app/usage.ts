import type { Hero } from '../contract/state.ts';
import { NOTES } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { cleanOff, kitFor, kitOf, type Kit } from '../core/checks.ts';
import { readiness, unasked, type Readiness } from '../core/levels.ts';
import { isBlank, readUsage, usageAnswers, usageErrors } from '../core/usage.ts';
import { isForeign, tagged } from '../lang/index.ts';
import { HERO_TYPES, STAGES, type Answer, type HeroType, type Stage, type Stat } from '../core/types.ts';
import { apply, put, safeAnswer, track } from './apply.ts';
import { reworded } from './reword.ts';
import { W } from './words/index.ts';

/** Числа из доказательств: слова вокруг них зависят от языка. */
const facts = (a: Answer): string => JSON.stringify(a.evidence.map((e) => [e.kind, e.date, e.output?.match(/\d+/g)]));
/** Ответ тот же, а написан на другом языке: меняем слова, но не дату и не историю. */
const sameFacts = (a: Answer | undefined, b: Answer): a is Answer => isForeign(a) && a?.judge.by === 'owner' && a.verdict === b.verdict && a.checkVersion === b.checkVersion && facts(a) === facts(b);
const same = (a: Answer | undefined, b: Answer): boolean => a?.judge.by === 'owner' && a.verdict === b.verdict && a.why === b.why && a.checkVersion === b.checkVersion && JSON.stringify(a.evidence) === JSON.stringify(b.evidence);

/** Что в ответах формы пора сменить. */
function due(h: Hero, now: number): { next: Answer[]; gone: string[]; words: Answer[] } {
  const at = new Date(now).toISOString();
  // Выбор человека форму не касается: выключенную «Пользу» могут включить, и ответы по ней должны быть на месте.
  const kit = kitFor({ ...h, off: [] });
  const want = Object.entries(usageAnswers(h.usage, { unreleased: h.unreleased, now })).flatMap(([id, w]) => { const k = kit.get(id); return k ? [safeAnswer({ id, ...w, judge: { by: 'owner' }, at, checkVersion: k.version, ...tagged() })] : []; });
  const words = want.flatMap((a) => { const was = h.answers[a.id]; return sameFacts(was, a) ? [reworded(was, a)] : []; });
  const next = want.filter((a) => !same(h.answers[a.id], a) && !words.some((w) => w.id === a.id));
  const gone = Object.values(h.answers).filter((a) => a.judge.by === 'owner' && !want.some((w) => w.id === a.id)).map((a) => a.id);
  return { next, gone, words };
}

/** Пересчитать ответы по форме владельца: числа стареют, продукт выходит. true — что-то изменилось. */
export function recount(h: Hero, now = Date.now(), rejoin = true, run?: string): boolean {
  const { next, gone, words } = due(h, now);
  for (const a of words) h.answers[a.id] = a;
  if (next.length === 0 && gone.length === 0) return words.length > 0;
  apply(h, next, { scene: false, note: NOTES.form, title: '', gone, said: 'form', rejoin, ...(run ? { run } : {}) });
  return true;
}

/** Изучали или испытывали — тип уже не сменить: ответы и история сняты не тем набором. */
export const canRetype = (h: Hero): boolean => h.assessedAt === null && h.left === null && h.runs.every((r) => r.stats.length === 0 && r.input + r.output === 0) && h.tasks.length === 0 && Object.values(h.answers).every((a) => a.judge.by === 'owner');

/** Сменить тип. Форма владельца остаётся, а ответы по ней считаем для нового набора. */
export function retype(h: Hero, type: HeroType): void {
  if (!HERO_TYPES.includes(type)) throw new Error(W.usage.noType);
  if (!canRetype(h)) throw new Error(W.usage.studied);
  h.type = type;
  delete h.focus;
  const kit = kitOf(type);
  h.answers = Object.fromEntries(Object.entries(h.answers).filter(([id]) => kit.get(id)));
  recount(h);
}

/** Когда характеристику последний раз читали целиком. В старых файлах героя этого дня нет: его помнят запуски. */
export const readAt = (h: Hero, stat: Stat): string | null => h.readAt?.[stat] ?? h.runs.filter((r) => r.reason === 'assess' && !r.missing && !r.changes && r.stats.includes(stat)).at(-1)?.at ?? null;
/** Набор стал шире: вернулись ответы, о которых последняя оценка не спрашивала. День чтения — самый давний из них, иначе старое выглядело бы свежим. */
function aged(h: Hero, was: Kit): void {
  const kit = kitFor(h);
  for (const s of kit.stats) {
    const days = kit.of(s).flatMap((k) => { const a = was.asks(s).includes(k) ? undefined : ofProgram(h.answers[k.id]); return a?.judge.by === 'model' ? [a.at] : []; });
    if (days.length > 0) h.readAt = { ...h.readAt, [s]: [...days, readAt(h, s) ?? []].flat().sort((a, b) => Date.parse(a) - Date.parse(b))[0]! };
  }
}

/** Поставить ступень вместе с ответами формы: часть из них зависит от того, для кого продукт. */
function settle(h: Hero, stage: Stage): void {
  h.stage = stage;
  if (h.usage) h.usage = { ...h.usage, own: stage === 'me' };
  const { next, gone, words } = due(h, Date.now());
  put(h, [...next, ...words], gone);
}

/** Готовность к каждой ступени — та, какой станет уровень, если выбрать её: считаем тем же, чем меняем. */
export function readyOf(h: Hero): Readiness[] {
  return readiness(h).map((r, i) => {
    if (r.stage === h.stage) return r;
    const as = { ...h, answers: { ...h.answers } };
    settle(as, r.stage);
    return readiness(as)[i] ?? r;
  });
}

/** Пометка истории — код: на экране фразу строят из `stage`. */
const NOW: Record<Stage, string> = { me: 'Теперь для себя', circle: 'Теперь для своих', all: 'Теперь для всех' };
/** Сменить, для кого продукт. Ответы остаются все: уровень считаем по набору новой ступени, а недостающее спросит следующая оценка. */
export function restage(h: Hero, stage: Stage): void {
  if (!STAGES.includes(stage)) throw new Error(W.usage.noStage);
  if (h.stage === stage) return;
  const was = kitFor(h);
  track(h, { note: NOW[stage], stage }, () => settle(h, stage));
  aged(h, was);
  trimLeft(h);
}

/** Сменить, что прокачивать. Ответы остаются все: выключенное перестаёт считаться, а включённое обратно снова в счёте. */
export function repick(h: Hero, raw: unknown): void {
  const off = cleanOff(raw);
  if (off.join() === h.off.join()) return;
  const was = kitFor(h);
  track(h, { note: NOTES.picked }, () => { h.off = off; });
  aged(h, was);
  trimLeft(h);
}

/** Прерванную оценку продолжим только там, где ещё есть о чём спросить. Критичное из выключенного могли принять, и спрашивать стало не о чем. */
export function leftOf(h: Hero): Hero['left'] {
  const kit = kitFor(h);
  const open = h.left?.missing ? unasked(kit, h.answers).map((c) => c.stat) : kit.assessed;
  const left = h.left?.stats.filter((s) => open.includes(s)) ?? [];
  return h.left && left.length > 0 ? { ...h.left, stats: left } : null;
}
export const trimLeft = (h: Hero): void => { h.left = leftOf(h); };

/** В прежних файлах «для себя» было галочкой формы, а не ступенью. true — героя изменили. */
export function alignStage(h: Hero): boolean {
  if (!h.usage || h.usage.own === (h.stage === 'me')) return false;
  if (h.usage.own) restage(h, 'me'); else h.usage = { ...h.usage, own: true };
  return true;
}

/** Форма из окна: проверяет сценарий, а не экран. */
export function setUsage(h: Hero, raw: unknown): void {
  const read = readUsage(raw);
  if (!read) throw new Error(W.usage.bad);
  const u = { ...read, own: h.stage === 'me' };
  const bad = Object.values(usageErrors(u, Date.now()))[0];
  if (bad) throw new Error(bad);
  h.usage = isBlank(u) ? null : u;
  // Ответ человека — своя запись: со сменой условий её не склеиваем.
  recount(h, Date.now(), false);
}
