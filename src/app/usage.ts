import type { Hero } from '../contract/state.ts';
import { kitOf } from '../core/checks.ts';
import { isBlank, readUsage, usageAnswers, usageErrors } from '../core/usage.ts';
import { HERO_TYPES, type Answer, type HeroType } from '../core/types.ts';
import { apply, FORM, safeAnswer } from './apply.ts';

const same = (a: Answer | undefined, b: Answer): boolean => a?.judge.by === 'owner' && a.verdict === b.verdict && a.why === b.why && a.checkVersion === b.checkVersion && JSON.stringify(a.evidence) === JSON.stringify(b.evidence);

/** Пересчитать ответы по форме владельца: числа стареют, продукт выходит. true — что-то изменилось. */
export function recount(h: Hero, now = Date.now(), rejoin = true, run?: string): boolean {
  const at = new Date(now).toISOString();
  const kit = kitOf(h.type);
  const want = Object.entries(usageAnswers(h.usage, { unreleased: h.unreleased, now })).flatMap(([id, w]) => { const k = kit.get(id); return k ? [safeAnswer({ id, ...w, judge: { by: 'owner' }, at, checkVersion: k.version })] : []; });
  const next = want.filter((a) => !same(h.answers[a.id], a));
  const gone = Object.values(h.answers).filter((a) => a.judge.by === 'owner' && !want.some((w) => w.id === a.id)).map((a) => a.id);
  if (next.length === 0 && gone.length === 0) return false;
  apply(h, next, { scene: false, note: FORM, title: '', gone, said: 'form', rejoin, ...(run ? { run } : {}) });
  return true;
}

/** Изучали или испытывали — тип уже не сменить: ответы и история сняты не тем набором. */
export const canRetype = (h: Hero): boolean => h.assessedAt === null && h.left === null && h.runs.length === 0 && h.tasks.length === 0 && Object.values(h.answers).every((a) => a.judge.by === 'owner');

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

/** Форма из окна: проверяет сценарий, а не экран. */
export function setUsage(h: Hero, raw: unknown): void {
  const u = readUsage(raw);
  if (!u) throw new Error('Неверные данные о пользователях');
  const bad = Object.values(usageErrors(u, Date.now()))[0];
  if (bad) throw new Error(bad);
  h.usage = isBlank(u) ? null : u;
  // Ответ человека — своя запись: со сменой условий её не склеиваем.
  recount(h, Date.now(), false);
}
