import { isAgreed } from './accepted.ts';
import { kitFor, kitOf, weightOf } from './checks.ts';
import { levelAfter, statLevel } from './levels.ts';
import type { Answers, HeroType, Stage, Stat } from './types.ts';

export interface Pupil { id: string; type: HeroType; stage: Stage; off: readonly Stat[]; answers: Answers }
export interface Teacher { id: string; type: HeroType; answers: Answers; mayTeach: boolean }
export interface Lesson { key: string; check: string; pupil: string; teacher: string; wound: boolean; gain: number }

/** Доказательство учителя сверено программой или получено расчётом и запуском. Слова пользователя — не доказательство, и «да» после принятой им находки — тоже. */
const proven = (a: Answers[string] | undefined): boolean =>
  a?.verdict === 'yes' && a.judge.by !== 'user' && !isAgreed(a) && (a.judge.by === 'program' || a.judge.by === 'trial' || a.evidence.some((e) => e.status === 'verified'));

/** Уроки ученика: сначала закрывающие ранение, потом более важные. Один урок на умение. */
export function lessons(pupil: Pupil, others: readonly Teacher[], held: ReadonlySet<string> = new Set()): Lesson[] {
  const out: Lesson[] = [];
  const kit = kitFor(pupil);
  for (const c of kit.checks) {
    if (!c.transferable || held.has(c.id) || pupil.answers[c.id]?.verdict !== 'no') continue;
    const teacher = others.find((t) => t.id !== pupil.id && t.mayTeach && kitOf(t.type).get(c.id) !== undefined && proven(t.answers[c.id]));
    if (!teacher) continue;
    const from = statLevel(kit, c.stat, pupil.answers);
    out.push({
      key: `${pupil.id}:${c.id}:${teacher.id}`, check: c.id, pupil: pupil.id, teacher: teacher.id,
      wound: from.wounds.includes(c.id),
      gain: (levelAfter(kit, c.stat, pupil.answers, [c.id]) ?? 0) - (from.level ?? 0),
    });
  }
  return out.sort((a, b) => Number(b.wound) - Number(a.wound) || weightOf(b.check) - weightOf(a.check) || b.gain - a.gain);
}
