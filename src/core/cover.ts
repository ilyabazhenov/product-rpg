import type { RawProbe } from './refute.ts';
import { more } from './marks.ts';
import type { Answer, Probe } from './types.ts';
import { W } from './words/index.ts';

/** Ответы на порции одного списка — один ответ. «Не нашёл» он значит, только если так сказала каждая ответившая; null — не ответила ни одна. */
export function joined(parts: readonly (RawProbe | null)[]): RawProbe | null {
  const got = parts.filter((p) => p !== null);
  if (got.length === 0) return null;
  const outcome = got.some((p) => p.flaws.length > 0) ? 'found' : got.find((p) => p.outcome !== 'clean')?.outcome ?? 'clean';
  return { id: got[0]!.id, outcome, why: got[0]!.why, places: got.flatMap((p) => p.places), flaws: got.flatMap((p) => p.flaws), fixed: got.flatMap((p) => p.fixed), seen: got.flatMap((p) => p.seen ?? []), ...(got.some((p) => p.cut) ? { cut: got.reduce((n, p) => n + (p.cut ?? 0), 0) } : {}) };
}

/** Больше мест не перечисляем: остальные — числом. */
const SHOWN = 30;

/** Места, о которых модель не ответила, не дают сказать «да». Подтверждённая находка остаётся находкой. `left` — сколько их всего, если в `missed` не все. `codes` — те же места словами, которые от языка не зависят: их сравнивают между проверками. */
export function covered(a: Answer, total: number, missed: readonly string[], left = missed.length, codes: readonly string[] = missed): Answer {
  const { full, ...own } = a.probe ?? {};
  // Без принятого ответ тоже держался бы не на всех местах.
  const whole = full && (({ verdict, why, evidence }) => ({ verdict, why, evidence }))(covered({ ...a, ...full, probe: own as Probe }, total, missed, left));
  const probe = a.probe && { ...own as Probe, map: { total, left, missed: missed.slice(0, SHOWN) }, ...(whole ? { full: whole } : {}) };
  const known = { ...a, ...(probe ? { probe } : {}) };
  if (missed.length === 0) return known;
  const gaps = [...new Set([...a.gaps ?? [], ...codes])];
  if (a.verdict !== 'yes' && a.verdict !== 'almost') return { ...known, gaps };
  const some = `${missed.slice(0, 3).join('; ')}${left > 3 ? more(left - 3) : ''}`;
  return { ...known, verdict: 'unknown', gaps, why: W.hunt.covered(total, left, some, a.why) };
}

/** Ответ пересчитали, а непросмотренные места прежние. Их коды у ответа уже есть, а слова в `map` могли быть на другом языке. */
export const coveredStill = (a: Answer, map: Probe['map']): Answer => (map ? covered(a, map.total, map.missed, map.left, a.gaps ?? map.missed) : a);
