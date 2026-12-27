import type { Batch, HeroView, Job, TaskView } from '../contract/state.ts';
import { isPending, type Objection } from '../core/accepted.ts';
import { kitFor, kitOf, needed } from '../core/checks.ts';
import type { FocusRow } from '../core/focus.ts';
import { STAT_NAMES } from '../core/names.ts';
import { isFresh } from '../core/levels.ts';
import { grows, inWork, mentions, plain, takenBy, type QuestPlan, type Shelf } from '../core/quest.ts';
import { samePlace } from '../core/refute.ts';
import { STAGES, type Flaw, type Stage, type Stat } from '../core/types.ts';
import type { Place } from './app.ts';
import { big, doneOf, jobOf, plural, time } from './format.ts';
import { goalFlaws } from './proofs.ts';
import { T } from './texts.ts';

const A = T.armory;

/** Очередь строк: прерванное и сданное, взятое в работу, потом по разделам. Идущее само — в конце: его ход виден в полосе и на карточке. */
export const STARTED = 2, RUNNING = 6;
const RANK: Record<Shelf, number> = { critical: 3, important: 4, rest: 5 };

/** Строка «Куда вложить силы». `show` — ключ предложения: задание соберём по нажатию. */
export interface Line { key: string; hero: HeroView; title: string; why: string; gain: string; wound: boolean; label: string; to: Place; rank: number; show?: string }

/** Весь прирост задания: одна работа часто поднимает несколько характеристик. */
export const gains = (q: QuestPlan): string => q.gains.filter(grows).map((g) => `${STAT_NAMES[g.stat]} ${g.from} → ${g.to}`).join(', ');

/** Правили, но в работу ещё не отдали. */
export const isDraft = (q: TaskView): boolean => q.state === 'open' && q.edited === true;

/** Строка отобранного или критичного. */
export interface Offer extends FocusRow { draft: boolean }
export interface Rows {
  working: TaskView[];
  /** Сначала это. */
  top: Offer[];
  /** Критичное сверх отобранного. */
  critical: Offer[];
  /** Попутно: ни на главном экране, ни в счётчике вкладки этого нет. */
  aside: FocusRow[];
  /** За что можно взяться: отобранное, за ним критичное. */
  offers: Offer[];
  /** Черновики, которых выше нет: урок, атака, попутное или проверка уже пройдена. */
  drafts: TaskView[];
  count: number;
}

/** Все строки вкладки «Задания». Предложение уходит, когда оно само или все его проверки уже в работе; урок его не прячет. Ступень прячет чужие предложения и черновики, а то, что в работе, видно всегда. */
export function rowsOf(hero: HeroView, stage: Stage = 'all'): Rows {
  const kit = kitOf(hero.type);
  const mine = (q: QuestPlan): boolean => stage === 'all' || q.checks.some((id) => { const c = kit.get(id); return c !== undefined && needed(c, stage); });
  const working = hero.tasks.filter(inWork);
  const taken = takenBy(hero.tasks);
  const drafted = (key: string): boolean => hero.tasks.some((q) => isDraft(q) && plain(q) && q.plan.key === key);
  // Пробитые места уже взяты все до одного: «Научить тесты» решит только новое испытание.
  const free = (rows: readonly FocusRow[] = []): Offer[] => rows.filter(({ plan: q, link }) => !taken(q) && mine(q) && (link || q.key !== 'К6' || hero.quests.some((x) => x.key === 'К6'))).map((r) => ({ ...r, draft: drafted(r.plan.key) }));
  const [top, critical] = [free(hero.focus?.top), free(hero.focus?.critical)];
  const offers = [...top, ...critical].filter((r) => !r.link);
  const drafts = hero.tasks.filter((q) => isDraft(q) && mine(q.plan) && !(plain(q) && offers.some((o) => o.plan.key === q.plan.key)));
  const aside = free(hero.focus?.aside).filter((r) => !r.draft);
  return { working, top, critical, aside, offers, drafts, count: working.length + top.length + critical.length + drafts.length };
}

/** Раздел задания. У урока, атаки и старого черновика важности нет: решает ранение. */
export const shelfOf = (q: Pick<QuestPlan, 'shelf' | 'wound'>): Shelf => q.shelf ?? (q.wound ? 'critical' : 'rest');
/** Что показать под названием: сценарий понятнее общей причины. */
export const reasonOf = (q: Pick<QuestPlan, 'story' | 'why'>): string => q.story ?? q.why;

/** Агент сказал «закроет только человек» и ждёт ответа. */
export const wordOn = (hero: HeroView, check: string): Objection | undefined => hero.objections?.find((o) => o.check === check && o.kind === 'checked' && isPending(o));

/** Чаты Claude Code есть только у папки: без неё разрешать нечего. */
export const hasFolder = (hero: HeroView): boolean => hero.sources.some((s) => s.kind === 'folder');

/** Проверка, которой не хватает только слова владельца. Были у задания места в коде — сначала проверяем их, как и у агента (`closedTo`). */
export function askedOf(hero: HeroView, q: TaskView): string | undefined {
  if (q.state !== 'failed' || q.attackId) return undefined;
  const open = q.plan.checks.filter((c) => !['yes', 'na'].includes(hero.answers[c]?.verdict ?? 'unknown'));
  return open.every((c) => hero.owner.includes(c) && !wordOn(hero, c) && !q.places?.[c]?.length) ? open[0] : undefined;
}

/** Что с заданием в работе: проверяем, не засчитано, где видны изменения. */
export function workText(hero: HeroView, q: TaskView): string {
  const by = q.agent?.sent && q.agent.sentAt ? { name: q.agent.name, at: time(q.agent.sentAt) } : null;
  if (q.state === 'checking' && by) return q.queued ? T.quest.sentAt(by.name, by.at, q.queued === 1) : T.quest.checkingBy(by.name, by.at);
  if (q.state === 'checking') return q.queued ? T.quest.inLine : T.run.recheck;
  if (askedOf(hero, q)) return `${T.quest.asked}. ${T.hero.needChats(hasFolder(hero))}`;
  if (q.state === 'failed') return [T.quest.failed, q.reason].filter(Boolean).join('. ');
  const seen = q.works.length > 1 ? T.quest.seenMany(q.works.length) : q.works[0] ? T.quest.seenIn(q.works[0].label) : T.quest.noWork;
  return [q.reason, seen].filter(Boolean).join('. ');
}

/** Место в очереди на проверку. */
export const queueTags = (q: TaskView): string[] => (q.queued ? [q.queued === 1 ? T.quest.nextUp : T.quest.queued(q.queued)] : []);

/** Задания, где видны изменения и которые можно отправить на проверку вместе. */
export const checkable = (hero: HeroView): TaskView[] => hero.tasks.filter((q) => (q.state === 'sent' || q.state === 'failed') && q.works.length > 0);
/** Какое по счёту задание общей проверки идёт. Работу агента в счёт не берём. */
export function batchText(hero: HeroView, job: Job): string | null {
  const b = hero.batch;
  if (!b?.live || job.kind !== 'recheck' || job.quest === null || !b.left.includes(job.quest)) return null;
  const done = b.accepted + b.refused + b.failed;
  return T.batch.step(done + 1, done + b.left.length);
}
/** Итог общей проверки. */
export function batchDone(b: Batch): string {
  const checked = b.accepted + b.refused;
  const failed = T.batch.failed(b.failed);
  if (checked === 0) return big(failed);
  return `${T.batch.checked(checked)}: ${[b.accepted > 0 && T.batch.accepted(b.accepted), b.refused > 0 && T.batch.refused(b.refused), b.failed > 0 && failed].filter(Boolean).join(', ')}`;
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
  if (job) add('job', { title: T.run[job.kind], why: job.kind === 'assess' ? T.run.progress(doneOf(job), job.stats.length) : job.note ?? T.run.leave, gain: '', wound: false, label: A.watch, rank: RUNNING, to: watchAt(job) });
  else if (hero.left) add('left', { title: T.hero.left(hero.left.why), why: hero.left.stats.map((s) => STAT_NAMES[s]).join(', '), gain: '', wound: false, label: A.continue, to: { at: 'hero', id: hero.id }, rank: 1 });
  // Перепроверка задания уже стоит первой строкой.
  const working = rows.working.filter((q) => q.id !== job?.quest);
  // Сданное ждёт проверки само: рук не просит.
  const mine = working.filter((q) => q.state !== 'checking');
  const rank = mine.length === 0 ? RUNNING : mine.some((q) => q.works.length > 0) ? 1 : STARTED;
  const [q] = working;
  // Несколько — одной строкой: иначе они вытеснили бы совет, с чего начать.
  if (working.length > 1) add('working', { title: A.working(plural(working.length, ...A.taskForms)), why: working.map((x) => x.plan.title).join('; '), gain: '', wound: working.some((x) => x.plan.wound), label: A.toQuests, to: { at: 'hero', id: hero.id, tab: 'quests' }, rank });
  else if (q) add('quest', { title: q.plan.title, why: workText(hero, q), gain: gains(q.plan), wound: q.plan.wound, label: q.works.length && q.state !== 'checking' ? A.check : T.open, to: { at: 'quest', id: hero.id, quest: q.id }, rank });
  const line = (plan: QuestPlan): Omit<Line, 'key' | 'hero' | 'to'> => ({ title: plan.title, why: reasonOf(plan), gain: gains(plan), wound: plan.wound, rank: RANK[shelfOf(plan)], label: T.open });
  // Критичный черновик не должен ждать за мелкими предложениями.
  const rest = [
    ...rows.offers.map(({ plan }) => ({ key: plan.key, ...line(plan), to: { at: 'hero', id: hero.id, tab: 'quests' } as Place, show: plan.key })),
    ...rows.drafts.map((d) => ({ key: d.id, ...line(d.plan), to: { at: 'quest', id: hero.id, quest: d.id } as Place })),
  ].sort((a, b) => a.rank - b.rank);
  for (const { key, ...x } of rest) add(key, x);
  return out;
}

/** Сколько критичных среди всех дел героя. */
export const criticalOf = (r: Rows): number => [...r.working.map((q) => q.plan), ...r.offers.map((o) => o.plan), ...r.drafts.map((q) => q.plan)].filter((p) => shelfOf(p) === 'critical').length;

/** Дела разных героев. В одном разделе вперёд идут ранения, потом продукты для всех: их ошибка заденет больше людей. Дальше — у кого критичного больше. */
export const byUrgency = (a: Line, b: Line): number =>
  a.rank - b.rank || Number(b.wound) - Number(a.wound) || STAGES.indexOf(b.hero.stage) - STAGES.indexOf(a.hero.stage) || criticalOf(rowsOf(b.hero)) - criticalOf(rowsOf(a.hero));

/** Сначала раненые, потом слабые, за ними те, где мало ответов. Те, что ещё не оценивали, — в конце, неподходящие — последними. */
export const weakFirst = (hero: HeroView): Stat[] => {
  const of = (s: Stat): number => { const l = hero.level.stats[s]; return l.na ? 101 : isFresh(l) ? 100 : (l.level ?? 50) - (l.wounds.length > 0 ? 100 : 0); };
  return [...kitFor(hero).stats].sort((a, b) => of(a) - of(b));
};

/** Уровень сравним только у продуктов с одной целью: сначала те, что для всех. В группе сильные впереди, а где мало данных — после них. Неизученные последними. */
const rank = (h: HeroView): number => (h.grade === null ? 100 : (STAGES.length - STAGES.indexOf(h.stage)) * 2 + Number(h.grade === 'few'));
export const byLevel = (a: HeroView, b: HeroView): number => rank(a) - rank(b) || (b.level.level ?? 0) - (a.level.level ?? 0);

/** Всё отобранное моделью сделано, и критичного сверх него нет: выбирать следующее или выпускать, решают в «Заданиях». */
export const finished = (h: HeroView): boolean => h.focus?.by === 'model' && h.focus.left === 0 && h.focus.critical.length === 0;
/** Есть ли что показать в полосе «Следующее задание». */
export const hasNext = (h: HeroView): boolean => { const { working, offers } = rowsOf(h); return working.length + offers.length > 0 || finished(h); };

type Told = Pick<TaskView, 'plan' | 'goals' | 'places' | 'attackId' | 'lesson' | 'text'>;
/** Места проверки, которые экран задания показывает. */
const listedOf = (hero: Pick<HeroView, 'answers'>, q: Told, c: string): Flaw[] => (hero.answers[c]?.verdict === 'yes' ? [] : goalFlaws(hero.answers[c], q.goals).flaws);
/** Текст для агента называет места, которых на экране уже нет. Принятое программа убирает сама, но не из строк, которые правил человек. Исправленное остаётся до конца работы. */
export const isStale = (hero: Pick<HeroView, 'answers'>, q: Told): boolean => Object.entries(q.places ?? {}).some(([c, own]) => { const now = listedOf(hero, q, c); return own.some((p) => !now.some((f) => samePlace(p, f)) && mentions(q.text, p, now)); });
/** Всё важное из текста для агента уже на экране: находки показаны, а образца из урока и ошибки испытания в нём нет. Такой текст можно свернуть. */
export function isTold(hero: Pick<HeroView, 'answers'>, q: Told): boolean {
  const open = q.plan.checks.filter((c) => !['yes', 'na'].includes(hero.answers[c]?.verdict ?? 'unknown'));
  return plain(q) && open.length > 0 && open.every((c) => listedOf(hero, q, c).length > 0) && !isStale(hero, q);
}
