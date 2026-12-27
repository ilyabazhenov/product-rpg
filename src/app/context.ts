import type { Effort, Fault, Hero, Job, JobKind, Quest, RunnerView, Settings, Source, SourceView, StatProgress, StepMode, TrialProgress, Work } from '../contract/state.ts';
import { mayRead, onGithub } from '../core/consent.ts';
import { FormError } from '../core/form.ts';
import type { RunnerId, Stat } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import type { Programs } from '../platform/programs.ts';
import { explain } from '../platform/trouble.ts';
import type { Runner } from '../runners/types.ts';
import { stoppable as stoppableGithub } from '../sources/github.ts';
import { stoppable as stoppableGit } from '../platform/git.ts';
import type { Store } from '../store/store.ts';
import type { Ground } from './material.ts';
import type { Waiting } from './queue.ts';
import type { Ranking } from './rank.ts';
import type { Waits } from './waits.ts';
import { W } from './words/index.ts';

export interface Running { view: Job; /** Проверка из очереди: следующая начнётся после неё. */ queued?: true; /** Почему сорвалась проверка задания и на ком. */ failed?: { fault: Fault; by: Effort | null }; stop: AbortController; /** Закончилась совсем: файлы больше не трогает. */ over: Promise<void> }

/** Общее для всех сценариев: данные героев, идущие работы и как сказать окну об изменении. */
export interface Ctx extends Ground {
  store: Store;
  programs: Programs;
  runners: Map<RunnerId, Runner>;
  heroes: Map<string, Hero>;
  settings: Settings;
  runnerViews: RunnerView[];
  jobs: Map<string, Running>;
  waits: Waits;
  /** Сданное агентами, до которого ещё не дошли. */
  queue: Waiting[];
  /** Номер героя → чем кончился прошлый вопрос о важности находок. */
  ranks: Map<string, Ranking>;
  /** Почему в прошлый раз не вышло выбрать, что исправить первым. Живёт в памяти. */
  picks: Map<string, string>;
  /** Какая-то работа закончилась: можно начинать следующую. */
  freed(r: Running): void;
  sourceViews: Map<string, SourceView>;
  /** Номер задания → где видны изменения. */
  works: Map<string, Work[]>;
  /** Номер героя → задания, которые только открыли. На диск они не пишутся. */
  looked: Map<string, Quest[]>;
  /** Убранные задания по номеру: их можно вернуть, пока приложение открыто. */
  dropped: Map<string, { hero: string; quest: Quest }>;
  /** Сообщить окну новое состояние. */
  changed(): void;
  /** Не бросает: не записалось — герой ждёт в памяти, и окно об этом говорит. */
  save(hero: Hero): Promise<void>;
}

/** Те же данные, но git и GitHub прерывает `signal`. Только для чтения: прерванный git молчит, и записывать такое нельзя. */
export const bound = (c: Ctx, signal: AbortSignal): Ctx => ({ ...c, git: stoppableGit(c.git, signal), github: stoppableGithub(c.github, signal) });

export function hero(c: Ctx, id: string): Hero {
  const h = c.heroes.get(id);
  if (!h) throw new Error(W.common.noHero);
  return h;
}

export const busy = (c: Ctx, id: string): Running | undefined => [...c.jobs.values()].find((j) => j.view.heroId === id);

export function startJob(c: Ctx, kind: JobKind, heroId: string, by: Effort | null, stats: readonly Stat[], job: (r: Running) => Promise<void>): Running {
  const now = busy(c, heroId);
  if (now) throw new Error(now.view.kind === 'download' ? W.common.loading : W.common.busy);
  const r: Running = {
    stop: new AbortController(), over: Promise.resolve(),
    view: {
      id: `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, kind, heroId, by, startedAt: new Date().toISOString(), stopping: false,
      stats: stats.map((stat): StatProgress => ({ stat, state: 'waiting', step: null, why: null, mode: null, note: null, steps: 0, startedAt: null, endedAt: null })), trial: null, quest: null, check: null, done: null, note: null,
    },
  };
  c.jobs.set(r.view.id, r);
  c.changed();
  r.over = job(r).catch((e: unknown) => { console.error(e); }).finally(() => { c.jobs.delete(r.view.id); c.freed(r); c.changed(); });
  return r;
}

export function progress(c: Ctx, r: Running, stat: Stat, patch: Partial<StatProgress>): void {
  const s = r.view.stats.find((x) => x.stat === stat);
  if (!s) return;
  const now = new Date().toISOString();
  if (patch.state === 'running') s.startedAt ??= now;
  if (patch.state === 'done' || patch.state === 'failed') s.endedAt = now;
  Object.assign(s, patch);
  if (s.state !== 'running') Object.assign(s, { step: null, why: null, mode: null });
  c.changed();
}
/** Путь называет модель, длина у него может быть любой. */
const STEP_MAX = 300;
const WHY_MAX = 120;
/** Слова модели, прочитавшей чужой код: невидимые знаки убираем, похожее на ключи прячем и только потом режем: разорванный ключ не узнать. */
export const safeText = (text: string | undefined, max: number): string => hideSecrets((text ?? '').slice(0, 2_000).replace(/\p{Cf}/gu, '').replace(/[\p{C}\s]+/gu, ' ')).trim().slice(0, max);
/** Что смотрит исполнитель и зачем. */
export const doing = (what: string, why?: string): Pick<StatProgress, 'step' | 'why'> => ({ step: what.slice(0, STEP_MAX), why: safeText(why, WHY_MAX) || null });
/** Начался другой проход: прежний шаг к нему не относится. */
export const turned = (mode: StepMode): Pick<StatProgress, 'step' | 'why' | 'mode'> => ({ step: null, why: null, mode });
/** Исполнитель обратился к проекту: что смотрит и который это раз. */
export function stepped(c: Ctx, r: Running, stat: Stat, what: string, why?: string): void {
  const s = r.view.stats.find((x) => x.stat === stat);
  if (s) progress(c, r, stat, { ...doing(what, why), steps: s.steps + 1 });
}
export function trialProgress(c: Ctx, r: Running, patch: Partial<TrialProgress>): void {
  r.view.trial = { phase: 'copy', clean: 0, attacks: [], current: null, bet: 0, log: '', ...r.view.trial, ...patch };
  c.changed();
}

/** Исполнитель по номеру: подключение могли удалить, а герой его помнит. */
export function runnerOf(c: Ctx, id: RunnerId): Runner {
  const r = c.runners.get(id);
  if (!r) throw new Error(W.common.noRunner);
  return r;
}

/** О сбое формы `core/form.ts` говорит модели, по-русски. Человеку — то же словами его языка. */
const FORM: Readonly<Record<string, keyof typeof W.form>> = { 'Ответ не по форме': 'shape', 'В ответе чужой номер оценки': 'run', 'В ответе незнакомый номер проверки': 'check', 'В ответе нет ни одного номера из списка': 'picks' };
export const message = (e: unknown): string => { const at = e instanceof FormError ? FORM[e.message] : undefined; return at ? W.form[at] : explain(e); };

/** Последний выбор исполнителя. Не записался — оценке это не помеха: в следующий раз выберут заново. */
export const keepChoice = (c: Ctx): Promise<void> => c.store.saveSettings(c.settings).catch((e: unknown) => { console.error('Выбор исполнителя не записался:', e); });

/** Исполнитель готов и пользователь разрешил ему читать этот продукт. `code` — увидит только код, без данных с GitHub. */
export function allow(c: Ctx, h: Hero, by: Effort, agreed: boolean, code = false): void {
  runnerOf(c, by.runner);
  const v = c.runnerViews.find((r) => r.id === by.runner);
  if (v && v.state !== 'ready' && v.state !== 'limit') throw new Error(v.note ?? W.common.notReady(v.name));
  if (code ? h.readers.includes(by.runner) : mayRead(h, by.runner)) return;
  if (!agreed) throw new Error(W.common.consent(h.name, v?.vendor ?? by.runner, !code && onGithub(h)));
  if (!h.readers.includes(by.runner)) h.readers.push(by.runner);
  if (onGithub(h)) h.githubReaders = [...new Set([...h.githubReaders ?? [], by.runner])];
}

export const folders = (h: Hero): Extract<Source, { kind: 'folder' }>[] => h.sources.filter((s) => s.kind === 'folder');
