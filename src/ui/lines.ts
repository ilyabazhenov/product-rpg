import type { HeroView, Job } from '../contract/state.ts';
import { STAT_NAMES } from '../core/names.ts';
import type { QuestPlan } from '../core/quest.ts';
import { STATS, type Stat } from '../core/types.ts';
import { questOf, type Place } from './app.ts';
import { jobOf } from './format.ts';
import { T } from './texts.ts';

const A = T.armory;

/** Строка «Куда вложить силы». `take` — задание ещё не взято, его возьмём по нажатию. */
export interface Line { key: string; hero: HeroView; title: string; why: string; gain: string; wound: boolean; label: string; to: Place; rank: number; take?: string }

/** Весь прирост задания: одна работа часто поднимает несколько характеристик. */
export const gains = (q: QuestPlan): string => q.gains.filter((g) => g.to > g.from).map((g) => `${STAT_NAMES[g.stat]} ${g.from} → ${g.to}`).join(', ');

/** Дела героя по порядку: что идёт, что прервалось, задание в работе, остальные задания. */
export function linesOf(hero: HeroView, jobs: readonly Job[]): Line[] {
  const out: Line[] = [];
  const add = (key: string, line: Omit<Line, 'key' | 'hero'>): void => { out.push({ key: `${hero.id}:${key}`, hero, ...line }); };
  const job = jobOf(jobs, hero.id);
  const q = questOf(hero);
  if (job) {
    const done = job.stats.filter((s) => s.state === 'done').length;
    add('job', { title: T.run[job.kind], why: job.kind === 'assess' ? T.run.progress(done, job.stats.length) : job.note ?? T.run.leave, gain: '', wound: false, label: A.watch, rank: 0,
      to: job.kind === 'trial' ? { at: 'trial', id: hero.id } : job.kind === 'recheck' ? { at: 'quest', id: hero.id } : job.kind === 'assess' ? { at: 'run', id: hero.id } : { at: 'hero', id: hero.id } });
  } else if (hero.left) add('left', { title: T.hero.left(hero.left.why), why: hero.left.stats.map((s) => STAT_NAMES[s]).join(', '), gain: '', wound: false, label: A.continue, to: { at: 'hero', id: hero.id }, rank: 1 });
  // Перепроверка задания уже стоит первой строкой.
  if (q && job?.kind !== 'recheck') add('quest', { title: q.plan.title, why: q.reason ?? (hero.works.length ? T.quest.seen : q.state === 'sent' ? T.quest.sent : q.plan.why), gain: gains(q.plan), wound: q.plan.wound, label: hero.works.length ? A.check : T.open, to: { at: 'quest', id: hero.id }, rank: hero.works.length ? 1 : 2 });
  // Начатое задание одним нажатием не подменяем, а во время проверки новое не взять: оба раза ведём к списку.
  const held = job !== undefined || (q !== null && (q.state !== 'open' || q.edited === true));
  for (const next of hero.quests) {
    if (q && !q.lesson && q.plan.key === next.key) continue;
    add(next.key, { title: next.title, why: next.why, gain: gains(next), wound: next.wound, rank: next.wound ? 3 : 4,
      ...(held ? { label: A.toQuests, to: { at: 'hero', id: hero.id, tab: 'quests' } } : { label: T.open, to: { at: 'quest', id: hero.id }, take: next.key }) });
  }
  return out;
}

/** Сначала раненые, потом слабые. Те, что ещё не оценивали, — в конце, неподходящие — последними. */
export const weakFirst = (hero: HeroView): Stat[] => {
  const of = (s: Stat): number => { const l = hero.level.stats[s]; return l.na ? 101 : l.level === null ? 100 : l.level - (l.wounds.length > 0 ? 50 : 0); };
  return [...STATS].sort((a, b) => of(a) - of(b));
};
