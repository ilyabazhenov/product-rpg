import { ASSESSED_STATS, checksOf } from './checks.ts';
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

export interface LevelOptions {
  /** Нынешняя версия ещё не выходила: проверки релиза ранением не считаются. */
  unreleased?: boolean;
}

/** Одной формы владельца для уровня мало: пока характеристику не оценивали, его числа ждут. */
const studied = (stat: Stat, answers: Answers): boolean => checksOf(stat).some((c) => answers[c.id] !== undefined && answers[c.id]!.judge.by !== 'owner');

export function statLevel(stat: Stat, answers: Answers, opts: LevelOptions = {}): StatLevel {
  const checks = checksOf(stat);
  if (!studied(stat, answers)) return { stat, level: null, na: false, unknown: 0, wounds: [] };
  let sum = 0;
  let applicable = 0;
  let unknown = 0;
  const wounds: string[] = [];
  for (const c of checks) {
    const v = answers[c.id]?.verdict ?? 'unknown';
    if (v === 'na') continue;
    applicable += 1;
    sum += POINTS[v];
    if (v === 'unknown') unknown += 1;
    if (v === 'no' && c.wound && !(stat === 'rel' && opts.unreleased)) wounds.push(c.id);
  }
  return { stat, level: applicable === 0 ? null : Math.floor((sum * 10) / applicable), na: applicable === 0, unknown, wounds };
}

export interface HeroLevel {
  stats: Record<Stat, StatLevel>;
  /** Из 100: доля доказанного среди всех подходящих проверок. null — герой не изучен. */
  level: number | null;
  /** Проверки без ответа, вместе с характеристиками, которые ещё не оценивали. */
  unknown: number;
  /** Сколько из них ответит только испытание: его ещё не было. Остальным не хватило данных. */
  awaitTrial: number;
  wounds: string[];
}

const verdictsOf = (stats: readonly Stat[], answers: Answers): Verdict[] => stats.flatMap((s) => { const known = studied(s, answers); return checksOf(s).map((c) => (known ? answers[c.id]?.verdict : undefined) ?? 'unknown'); }).filter((v) => v !== 'na');
/** 100 — только когда доказано всё: 99,5 до сотни не округляем. */
function share(verdicts: readonly Verdict[]): number {
  const sum = verdicts.reduce((a, v) => a + POINTS[v], 0);
  return sum === verdicts.length ? 100 : Math.min(99, Math.round((sum * 100) / verdicts.length));
}

/**
 * Уровень героя считаем по самим проверкам, а не по уровням характеристик: каждая доказанная видна в числе.
 * Непроверенное ничего не даёт, поэтому первая оценка характеристики уровень не уронит.
 */
export function heroLevel(answers: Answers, opts: LevelOptions = {}): HeroLevel {
  const list = STATS.map((s) => statLevel(s, answers, opts));
  const verdicts = verdictsOf(STATS, answers);
  return {
    stats: Object.fromEntries(list.map((l) => [l.stat, l])) as Record<Stat, StatLevel>,
    level: list.some((l) => l.level !== null) ? share(verdicts) : null,
    unknown: verdicts.filter((v) => v === 'unknown').length,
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
  return stats.length > 0 ? { stats, rest: share(verdictsOf(STATS.filter((s) => !stats.includes(s)), answers)) } : null;
}

/** Каким станет уровень, если эти проверки получат «да». */
export function levelAfter(stat: Stat, answers: Answers, fixed: readonly string[], opts: LevelOptions = {}): number | null {
  const next: Answers = { ...answers };
  for (const id of fixed) {
    const a = next[id];
    if (a) next[id] = { ...a, verdict: 'yes' };
  }
  return statLevel(stat, next, opts).level;
}
