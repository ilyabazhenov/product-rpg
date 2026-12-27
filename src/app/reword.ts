import type { Hero } from '../contract/state.ts';
import { ofProgram } from '../core/change.ts';
import { isMark, mark } from '../core/marks.ts';
import type { Answer } from '../core/types.ts';
import { isForeign, tagged } from '../lang/index.ts';
import { safeAnswer } from './apply.ts';

/** Прежний ответ новыми словами. Дата, коммит и всё, что решает, остаются. */
export function reworded(was: Answer, now: Answer): Answer {
  const { lang: _, gaps: __, ...rest } = was;
  const { why, evidence, gaps } = safeAnswer(now);
  return { ...rest, why, evidence, ...(gaps ? { gaps } : {}), ...tagged() };
}

/** Объяснение — целиком готовая фраза программы: её знаем на всех языках, и слова меняем без пересчёта. */
const WHOLE = ['outdated', 'noForm', 'blind'] as const;
export function respoken(a: Answer): void {
  const kind = isForeign(a) ? WHOLE.find((k) => isMark(k, a.why)) : undefined;
  if (!kind) return;
  a.why = mark(kind);
  delete a.lang;
  Object.assign(a, tagged());
}

/** Ответ расчёта записан на прежнем языке: слова можно пересчитать без модели. */
export const speaksOther = (a: Answer | undefined): boolean => { const own = ofProgram(a); return own?.judge.by === 'program' && isForeign(own); };

/** Сменить слова у ответа программы, если сам ответ тот же. Поверх него может лежать слово человека: его не трогаем. Другой ответ — уже новость, о ней скажет обычная проверка. true — сменили. */
export function reword(h: Hero, now: Answer): boolean {
  const top = h.answers[now.id];
  const own = ofProgram(top);
  if (!top || !own || !speaksOther(top) || own.verdict !== now.verdict || own.checkVersion !== now.checkVersion) return false;
  const next = reworded(own, now);
  h.answers[now.id] = top === own ? next : { ...top, before: next };
  return true;
}
