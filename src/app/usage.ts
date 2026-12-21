import type { Hero } from '../contract/state.ts';
import { checkById } from '../core/checks.ts';
import { isBlank, readUsage, usageAnswers, usageErrors, withoutOldResult } from '../core/usage.ts';
import type { Answer } from '../core/types.ts';
import { apply, safeAnswer } from './apply.ts';

const same = (a: Answer | undefined, b: Answer): boolean => a?.judge.by === 'owner' && a.verdict === b.verdict && a.why === b.why && a.checkVersion === b.checkVersion && JSON.stringify(a.evidence) === JSON.stringify(b.evidence);

/** Пересчитать ответы по форме владельца: числа стареют, срок проходит, продукт выходит. true — что-то изменилось. */
export function recount(h: Hero, now = Date.now(), rejoin = true): boolean {
  const at = new Date(now).toISOString();
  const want = Object.entries(usageAnswers(h.usage, { unreleased: h.unreleased, now })).map(([id, w]) => safeAnswer({ id, ...w, judge: { by: 'owner' }, at, checkVersion: checkById(id)!.version }));
  const next = want.filter((a) => !same(h.answers[a.id], a));
  const gone = Object.values(h.answers).filter((a) => a.judge.by === 'owner' && !want.some((w) => w.id === a.id)).map((a) => a.id);
  if (next.length === 0 && gone.length === 0) return false;
  apply(h, next, { scene: false, note: 'С ваших слов', title: '', gone, said: 'form', rejoin });
  return true;
}

/** Форма из окна: проверяет сценарий, а не экран. */
export function setUsage(h: Hero, raw: unknown): void {
  const u = readUsage(raw);
  if (!u) throw new Error('Неверные данные о пользователях');
  const bad = Object.values(usageErrors(u, Date.now()))[0];
  if (bad) throw new Error(bad);
  h.usage = isBlank(u) ? null : withoutOldResult(h.usage, u);
  // Ответ человека — своя запись: со сменой условий её не склеиваем.
  recount(h, Date.now(), false);
}
