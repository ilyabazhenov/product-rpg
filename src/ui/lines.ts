import type { HeroView, Job, TaskView } from '../contract/state.ts';
import { kitOf } from '../core/checks.ts';
import { needed } from '../core/levels.ts';
import { inWork, plain, takenBy, type QuestPlan } from '../core/quest.ts';
import type { Stage, Stat } from '../core/types.ts';
import type { Place } from './app.ts';
import { doneOf, jobOf, plural } from './format.ts';
import { T } from './texts.ts';

const A = T.armory;

/** Строка «Куда вложить силы». `show` — ключ предложения: задание соберём по нажатию. */
export interface Line { key: string; hero: HeroView; title: string; why: string; gain: string; wound: boolean; label: string; to: Place; rank: number; show?: string }

/** Весь прирост задания: одна работа часто поднимает несколько характеристик. */
export const gains = (hero: Pick<HeroView, 'type'>, q: QuestPlan): string => q.gains.filter((g) => g.to > g.from).map((g) => `${kitOf(hero.type).names[g.stat]} ${g.from} → ${g.to}`).join(', ');

/** Правили, но в работу ещё не отдали. */
export const isDraft = (q: TaskView): boolean => q.state === 'open' && q.edited === true;

export interface Rows {
  working: TaskView[];
  offers: { plan: QuestPlan; draft: boolean }[];
  /** Черновики, чьего предложения в списке нет: урок, атака или проверка уже пройдена. */
  drafts: TaskView[];
  count: number;
}

/** Все строки вкладки «Задания». Предложение уходит, когда оно само или все его проверки уже в работе; урок его не прячет. Ступень прячет чужие предложения и черновики, а то, что в работе, видно всегда. */
export function rowsOf(hero: HeroView, stage: Stage = 'all'): Rows {
  const kit = kitOf(hero.type);
  const mine = (q: QuestPlan): boolean => stage === 'all' || q.checks.some((id) => { const c = kit.get(id); return c !== undefined && needed(c, stage); });
  const working = hero.tasks.filter(inWork);
  const taken = takenBy(hero.tasks);
  const offers = hero.quests.filter((q) => !taken(q) && mine(q)).map((plan) => ({ plan, draft: hero.tasks.some((q) => isDraft(q) && plain(q) && q.plan.key === plan.key) }));
  const drafts = hero.tasks.filter((q) => isDraft(q) && mine(q.plan) && !(plain(q) && offers.some((o) => o.plan.key === q.plan.key)));
  return { working, offers, drafts, count: working.length + offers.length + drafts.length };
}

/** Что с заданием в работе: проверяем, не засчитано, где видны изменения. */
export function workText(q: TaskView): string {
  if (q.state === 'checking') return T.run.recheck;
  if (q.state === 'failed') return [T.quest.failed, q.reason].filter(Boolean).join('. ');
  const seen = q.works.length > 1 ? T.quest.seenMany(q.works.length) : q.works[0] ? T.quest.seenIn(q.works[0].label) : T.quest.noWork;
  return [q.reason, seen].filter(Boolean).join('. ');
}

/** Экран, где видно идущую работу. */
export const watchAt = (job: Job): Place =>
  job.kind === 'recheck' && job.quest !== null ? { at: 'quest', id: job.heroId, quest: job.quest } : job.kind === 'trial' ? { at: 'trial', id: job.heroId } : job.kind === 'assess' ? { at: 'run', id: job.heroId } : { at: 'hero', id: job.heroId };

/** Дела героя по порядку: что идёт, что прервалось, задания в работе, остальные задания. */
export function linesOf(hero: HeroView, jobs: readonly Job[]): Line[] {
  const out: Line[] = [];
  const add = (key: string, line: Omit<Line, 'key' | 'hero'>): void => { out.push({ key: `${hero.id}:${key}`, hero, ...line }); };
  const job = jobOf(jobs, hero.id);
  const rows = rowsOf(hero);
  if (job) add('job', { title: T.run[job.kind], why: job.kind === 'assess' ? T.run.progress(doneOf(job), job.stats.length) : job.note ?? T.run.leave, gain: '', wound: false, label: A.watch, rank: 0, to: watchAt(job) });
  else if (hero.left) add('left', { title: T.hero.left(hero.left.why), why: hero.left.stats.map((s) => kitOf(hero.type).names[s]).join(', '), gain: '', wound: false, label: A.continue, to: { at: 'hero', id: hero.id }, rank: 1 });
  // Перепроверка задания уже стоит первой строкой.
  const working = rows.working.filter((q) => q.id !== job?.quest);
  const rank = working.some((q) => q.works.length > 0) ? 1 : 2;
  const [q] = working;
  // Несколько — одной строкой: иначе они вытеснили бы совет, с чего начать.
  if (working.length > 1) add('working', { title: A.working(plural(working.length, ...A.taskForms)), why: working.map((x) => x.plan.title).join('; '), gain: '', wound: working.some((x) => x.plan.wound), label: A.toQuests, to: { at: 'hero', id: hero.id, tab: 'quests' }, rank });
  else if (q) add('quest', { title: q.plan.title, why: workText(q), gain: gains(hero, q.plan), wound: q.plan.wound, label: q.works.length ? A.check : T.open, to: { at: 'quest', id: hero.id, quest: q.id }, rank });
  for (const { plan } of rows.offers) add(plan.key, { title: plan.title, why: plan.why, gain: gains(hero, plan), wound: plan.wound, rank: plan.wound ? 3 : 4, label: T.open, to: { at: 'hero', id: hero.id, tab: 'quests' }, show: plan.key });
  for (const d of rows.drafts) add(d.id, { title: d.plan.title, why: d.plan.why, gain: gains(hero, d.plan), wound: d.plan.wound, rank: d.plan.wound ? 3 : 4, label: T.open, to: { at: 'quest', id: hero.id, quest: d.id } });
  return out;
}

/** Сначала раненые, потом слабые. Те, что ещё не оценивали, — в конце, неподходящие — последними. */
export const weakFirst = (hero: HeroView): Stat[] => {
  const of = (s: Stat): number => { const l = hero.level.stats[s]; return l.na ? 101 : l.level === null ? 100 : l.level - (l.wounds.length > 0 ? 50 : 0); };
  return [...kitOf(hero.type).stats].sort((a, b) => of(a) - of(b));
};
