import { checksFor } from './checks.ts';
import { levelAfter, statLevel, type LevelOptions } from './levels.ts';
import type { Answers, HeroType } from './types.ts';

export interface Pupil { id: string; type: HeroType; answers: Answers; opts?: LevelOptions }
export interface Teacher { id: string; type: HeroType; answers: Answers; mayTeach: boolean }
export interface Lesson { key: string; check: string; pupil: string; teacher: string; wound: boolean; gain: number }

/** Доказательство учителя сверено программой или получено расчётом и запуском. Слова пользователя — не доказательство. */
const proven = (a: Answers[string] | undefined): boolean =>
  a?.verdict === 'yes' && a.judge.by !== 'user' && (a.judge.by === 'program' || a.judge.by === 'trial' || a.evidence.some((e) => e.status === 'verified'));

/** Уроки ученика: сначала закрывающие ранение, потом дающие больше уровня. Один урок на умение. */
export function lessons(pupil: Pupil, others: readonly Teacher[]): Lesson[] {
  const out: Lesson[] = [];
  for (const c of checksFor(pupil.type)) {
    if (!c.transferable || pupil.answers[c.id]?.verdict !== 'no') continue;
    const teacher = others.find((t) => t.id !== pupil.id && t.mayTeach && checksFor(t.type).includes(c) && proven(t.answers[c.id]));
    if (!teacher) continue;
    const from = statLevel(c.stat, pupil.answers, pupil.opts);
    out.push({
      key: `${pupil.id}:${c.id}:${teacher.id}`, check: c.id, pupil: pupil.id, teacher: teacher.id,
      wound: from.wounds.includes(c.id),
      gain: (levelAfter(c.stat, pupil.answers, [c.id], pupil.opts) ?? 0) - (from.level ?? 0),
    });
  }
  return out.sort((a, b) => Number(b.wound) - Number(a.wound) || b.gain - a.gain);
}
