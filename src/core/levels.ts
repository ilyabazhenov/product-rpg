import { ASSESSED_STATS, checkById, checksOf } from './checks.ts';
import { STATS, type Answers, type Stat, type Verdict } from './types.ts';

export interface StatLevel {
  stat: Stat;
  /** null — характеристику ещё не оценивали или она не подходит (`na`). */
  level: number | null;
  /** Ни одна проверка не подходит продукту: уровня нет и не будет. */
  na: boolean;
  unknown: number;
  wounds: string[];
}

export const POINTS: Record<Verdict, number> = { yes: 1, almost: 0.5, no: 0, unknown: 0, na: 0 };

/** Вес проверки. Убранная из списка весит единицу: её вес мы больше не знаем. */
export const weightOf = (id: string): number => checkById(id)?.weight ?? 1;
/** Сколько уровня не хватает из-за ответа: вес × недоказанное. По этому числу и стоят задания. */
export const lostBy = (id: string, v: Verdict): number => (v === 'na' ? 0 : weightOf(id) * (1 - POINTS[v]));

/** Одной формы владельца для уровня мало: пока характеристику не оценивали, его числа ждут. */
const studied = (stat: Stat, answers: Answers): boolean => checksOf(stat).some((c) => answers[c.id] !== undefined && answers[c.id]!.judge.by !== 'owner');

export function statLevel(stat: Stat, answers: Answers): StatLevel {
  const checks = checksOf(stat);
  if (!studied(stat, answers)) return { stat, level: null, na: false, unknown: 0, wounds: [] };
  let sum = 0;
  let applicable = 0;
  let unknown = 0;
  const wounds: string[] = [];
  for (const c of checks) {
    const v = answers[c.id]?.verdict ?? 'unknown';
    if (v === 'na') continue;
    applicable += c.weight;
    sum += c.weight * POINTS[v];
    if (v === 'unknown') unknown += 1;
    if (v === 'no' && c.wound) wounds.push(c.id);
  }
  return { stat, level: applicable === 0 ? null : Math.floor((sum * 10) / applicable), na: applicable === 0, unknown, wounds };
}

export interface HeroLevel {
  stats: Record<Stat, StatLevel>;
  /** Из 100: доля доказанного среди всех подходящих проверок с учётом веса. null — герой не изучен. */
  level: number | null;
  /** Проверки без ответа, вместе с характеристиками, которые ещё не оценивали. */
  unknown: number;
  /** Сколько из них ответит только испытание: его ещё не было. Остальным не хватило данных. */
  awaitTrial: number;
  wounds: string[];
}

interface Vote { v: Verdict; w: number }
const votesOf = (stats: readonly Stat[], answers: Answers): Vote[] => stats.flatMap((s) => { const known = studied(s, answers); return checksOf(s).map((c): Vote => ({ v: (known ? answers[c.id]?.verdict : undefined) ?? 'unknown', w: c.weight })); }).filter((x) => x.v !== 'na');
const weigh = (votes: readonly Vote[]): number => votes.reduce((a, x) => a + x.w, 0);
/** 100 — только когда доказано всё: 99,5 до сотни не округляем. */
function share(votes: readonly Vote[]): number {
  const [sum, all] = [votes.reduce((a, x) => a + x.w * POINTS[x.v], 0), weigh(votes)];
  return sum === all ? 100 : Math.min(99, Math.round((sum * 100) / all));
}

/** Сумма весов проверок в счёте уровня героя. */
export const inCount = (answers: Answers): number => weigh(votesOf(STATS, answers));

/**
 * Уровень героя считаем по самим проверкам, а не по уровням характеристик: каждая доказанная видна в числе.
 * Непроверенное ничего не даёт, поэтому первая оценка характеристики уровень не уронит.
 */
export function heroLevel(answers: Answers): HeroLevel {
  const list = STATS.map((s) => statLevel(s, answers));
  const votes = votesOf(STATS, answers);
  return {
    stats: Object.fromEntries(list.map((l) => [l.stat, l])) as Record<Stat, StatLevel>,
    level: list.some((l) => l.level !== null) ? share(votes) : null,
    unknown: votes.filter((x) => x.v === 'unknown').length,
    awaitTrial: STATS.flatMap((s) => checksOf(s)).filter((c) => (c.stat === 'tst' || c.by === 'trial') && !answers[c.id]).length,
    wounds: list.flatMap((l) => l.wounds),
  };
}

/**
 * Характеристики, которые ещё ни разу не оценивали, и уровень по остальным: по нему видно, что герой не стал хуже.
 * «Тесты» сюда не входят: у них своё испытание. null — говорить не о чем.
 */
export function unassessed(l: HeroLevel, answers: Answers): { stats: Stat[]; rest: number } | null {
  const stats = l.level === null ? [] : ASSESSED_STATS.filter((s) => l.stats[s].level === null && !l.stats[s].na);
  return stats.length > 0 ? { stats, rest: share(votesOf(STATS.filter((s) => !stats.includes(s)), answers)) } : null;
}

/** Каким станет уровень, если эти проверки получат «да». */
export function levelAfter(stat: Stat, answers: Answers, fixed: readonly string[]): number | null {
  const next: Answers = { ...answers };
  for (const id of fixed) {
    const a = next[id];
    if (a) next[id] = { ...a, verdict: 'yes' };
  }
  return statLevel(stat, next).level;
}
