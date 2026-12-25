import type { Hero } from '../contract/state.ts';
import { NOTES } from '../core/cause.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { readiness, unasked, type Readiness } from '../core/levels.ts';
import { STAGE_NAMES } from '../core/names.ts';
import { isBlank, readUsage, usageAnswers, usageErrors } from '../core/usage.ts';
import { HERO_TYPES, STAGES, type Answer, type HeroType, type Stage } from '../core/types.ts';
import { apply, put, safeAnswer, track } from './apply.ts';

const same = (a: Answer | undefined, b: Answer): boolean => a?.judge.by === 'owner' && a.verdict === b.verdict && a.why === b.why && a.checkVersion === b.checkVersion && JSON.stringify(a.evidence) === JSON.stringify(b.evidence);

/** Что в ответах формы пора сменить. */
function due(h: Hero, now: number): { next: Answer[]; gone: string[] } {
  const at = new Date(now).toISOString();
  const kit = kitFor(h);
  const want = Object.entries(usageAnswers(h.usage, { unreleased: h.unreleased, now })).flatMap(([id, w]) => { const k = kit.get(id); return k ? [safeAnswer({ id, ...w, judge: { by: 'owner' }, at, checkVersion: k.version })] : []; });
  const next = want.filter((a) => !same(h.answers[a.id], a));
  const gone = Object.values(h.answers).filter((a) => a.judge.by === 'owner' && !want.some((w) => w.id === a.id)).map((a) => a.id);
  return { next, gone };
}

/** Пересчитать ответы по форме владельца: числа стареют, продукт выходит. true — что-то изменилось. */
export function recount(h: Hero, now = Date.now(), rejoin = true, run?: string): boolean {
  const { next, gone } = due(h, now);
  if (next.length === 0 && gone.length === 0) return false;
  apply(h, next, { scene: false, note: NOTES.form, title: '', gone, said: 'form', rejoin, ...(run ? { run } : {}) });
  return true;
}

/** Изучали или испытывали — тип уже не сменить: ответы и история сняты не тем набором. */
export const canRetype = (h: Hero): boolean => h.assessedAt === null && h.left === null && h.runs.every((r) => r.stats.length === 0 && r.input + r.output === 0) && h.tasks.length === 0 && Object.values(h.answers).every((a) => a.judge.by === 'owner');

/** Сменить тип. Форма владельца остаётся, а ответы по ней считаем для нового набора. */
export function retype(h: Hero, type: HeroType): void {
  if (!HERO_TYPES.includes(type)) throw new Error('Такого типа нет');
  if (!canRetype(h)) throw new Error('Героя уже изучали: тип не сменить. Добавьте продукт заново');
  h.type = type;
  // Согласие давали на код, а не на слайды и документы.
  h.readers = [];
  const kit = kitOf(type);
  h.answers = Object.fromEntries(Object.entries(h.answers).filter(([id]) => kit.get(id)));
  recount(h);
}

/** Поставить ступень вместе с ответами формы: часть из них зависит от того, для кого продукт. */
function settle(h: Hero, stage: Stage): void {
  h.stage = stage;
  if (h.usage) h.usage = { ...h.usage, own: stage === 'me' };
  const { next, gone } = due(h, Date.now());
  put(h, next, gone);
}

/** Готовность к каждой ступени — та, какой станет уровень, если выбрать её: считаем тем же, чем меняем. */
export function readyOf(h: Hero): Readiness[] {
  return readiness(h.type, h.answers).map((r, i) => {
    if (r.stage === h.stage) return r;
    const as = { ...h, answers: { ...h.answers } };
    settle(as, r.stage);
    return readiness(h.type, as.answers)[i] ?? r;
  });
}

/** Сменить, для кого продукт. Ответы остаются все: уровень считаем по набору новой ступени, а недостающее спросит следующая оценка. */
export function restage(h: Hero, stage: Stage): void {
  if (!STAGES.includes(stage)) throw new Error('Такой ступени нет');
  if (h.stage === stage) return;
  track(h, { note: `Теперь ${STAGE_NAMES[stage].toLowerCase()}`, stage }, () => settle(h, stage));
  // Прерванную оценку продолжим только там, где на новой ступени ещё есть о чём спросить.
  const kit = kitFor(h);
  const open = h.left?.missing ? unasked(kit, h.answers).map((c) => c.stat) : kit.assessed;
  const left = h.left?.stats.filter((s) => open.includes(s)) ?? [];
  h.left = h.left && left.length > 0 ? { ...h.left, stats: left } : null;
}

/** В прежних файлах «для себя» было галочкой формы, а не ступенью. true — героя изменили. */
export function alignStage(h: Hero): boolean {
  if (!h.usage || h.usage.own === (h.stage === 'me')) return false;
  if (h.usage.own) restage(h, 'me'); else h.usage = { ...h.usage, own: true };
  return true;
}

/** Форма из окна: проверяет сценарий, а не экран. */
export function setUsage(h: Hero, raw: unknown): void {
  const read = readUsage(raw);
  if (!read) throw new Error('Неверные данные о пользователях');
  const u = { ...read, own: h.stage === 'me' };
  const bad = Object.values(usageErrors(u, Date.now()))[0];
  if (bad) throw new Error(bad);
  h.usage = isBlank(u) ? null : u;
  // Ответ человека — своя запись: со сменой условий её не склеиваем.
  recount(h, Date.now(), false);
}
