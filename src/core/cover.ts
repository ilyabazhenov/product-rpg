import type { RawProbe } from './refute.ts';
import type { Answer, Probe } from './types.ts';

/** Ответы на порции одного списка — один ответ. «Не нашёл» он значит, только если так сказала каждая ответившая; null — не ответила ни одна. */
export function joined(parts: readonly (RawProbe | null)[]): RawProbe | null {
  const got = parts.filter((p) => p !== null);
  if (got.length === 0) return null;
  const outcome = got.some((p) => p.flaws.length > 0) ? 'found' : got.find((p) => p.outcome !== 'clean')?.outcome ?? 'clean';
  return { id: got[0]!.id, outcome, why: got[0]!.why, places: got.flatMap((p) => p.places), flaws: got.flatMap((p) => p.flaws), fixed: got.flatMap((p) => p.fixed), seen: got.flatMap((p) => p.seen ?? []), ...(got.some((p) => p.cut) ? { cut: got.reduce((n, p) => n + (p.cut ?? 0), 0) } : {}) };
}

/** Больше мест не перечисляем: остальные — числом. */
const SHOWN = 30;

/** Места, о которых модель не ответила, не дают сказать «да». Подтверждённая находка остаётся находкой. `left` — сколько их всего, если в `missed` не все. */
export function covered(a: Answer, total: number, missed: readonly string[], left = missed.length): Answer {
  const { full, ...own } = a.probe ?? {};
  // Без принятого ответ тоже держался бы не на всех местах.
  const whole = full && (({ verdict, why, evidence }) => ({ verdict, why, evidence }))(covered({ ...a, ...full, probe: own as Probe }, total, missed, left));
  const probe = a.probe && { ...own as Probe, map: { total, left, missed: missed.slice(0, SHOWN) }, ...(whole ? { full: whole } : {}) };
  const known = { ...a, ...(probe ? { probe } : {}) };
  if (missed.length === 0) return known;
  const gaps = [...new Set([...a.gaps ?? [], ...missed])];
  if (a.verdict !== 'yes' && a.verdict !== 'almost') return { ...known, gaps };
  const some = `${missed.slice(0, 3).join('; ')}${left > 3 ? ` и ещё ${left - 3}` : ''}`;
  return { ...known, verdict: 'unknown', gaps, why: `Опасных мест в коде ${total}, без ответа модели осталось ${left}: ${some}. Об остальном модель сказала: ${a.why}` };
}
