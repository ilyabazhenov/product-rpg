import type { Effort, Hero, Job, JobKind, Quest, RunnerView, Settings, Source, SourceView, StatProgress, TrialProgress, Work } from '../contract/state.ts';
import { isPaper } from '../core/names.ts';
import type { RunnerId, Stat } from '../core/types.ts';
import type { Programs } from '../platform/programs.ts';
import { explain } from '../platform/trouble.ts';
import type { Runner } from '../runners/types.ts';
import { stoppable as stoppableGithub } from '../sources/github.ts';
import { stoppable as stoppableGit } from '../platform/git.ts';
import type { Store } from '../store/store.ts';
import type { Ground } from './material.ts';
import type { Waits } from './waits.ts';

export interface Running { view: Job; stop: AbortController; /** Закончилась совсем: файлы больше не трогает. */ over: Promise<void> }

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
  if (!h) throw new Error('Такого героя уже нет');
  return h;
}

export const busy = (c: Ctx, id: string): Running | undefined => [...c.jobs.values()].find((j) => j.view.heroId === id);

export function startJob(c: Ctx, kind: JobKind, heroId: string, by: Effort | null, stats: readonly Stat[], job: (r: Running) => Promise<void>): Running {
  const now = busy(c, heroId);
  if (now) throw new Error(now.view.kind === 'download' ? 'Подождите, проект ещё загружается' : 'Этот герой сейчас занят: дождитесь конца или остановите');
  const r: Running = {
    stop: new AbortController(), over: Promise.resolve(),
    view: {
      id: `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, kind, heroId, by, startedAt: new Date().toISOString(), stopping: false,
      stats: stats.map((stat): StatProgress => ({ stat, state: 'waiting', step: null, note: null, steps: 0, startedAt: null, endedAt: null })), trial: null, quest: null, check: null, done: null, note: null,
    },
  };
  c.jobs.set(r.view.id, r);
  c.changed();
  r.over = job(r).catch((e: unknown) => { console.error(e); }).finally(() => { c.jobs.delete(r.view.id); c.changed(); });
  return r;
}

export function progress(c: Ctx, r: Running, stat: Stat, patch: Partial<StatProgress>): void {
  const s = r.view.stats.find((x) => x.stat === stat);
  if (!s) return;
  const now = new Date().toISOString();
  if (patch.state === 'running') s.startedAt ??= now;
  if (patch.state === 'done' || patch.state === 'failed') s.endedAt = now;
  Object.assign(s, patch);
  c.changed();
}
/** Путь называет модель, длина у него может быть любой. */
const STEP_MAX = 300;
/** Исполнитель обратился к проекту: что смотрит и который это раз. */
export function stepped(c: Ctx, r: Running, stat: Stat, what: string): void {
  const s = r.view.stats.find((x) => x.stat === stat);
  if (s) progress(c, r, stat, { step: what.slice(0, STEP_MAX), steps: s.steps + 1 });
}
export function trialProgress(c: Ctx, r: Running, patch: Partial<TrialProgress>): void {
  r.view.trial = { phase: 'copy', clean: 0, attacks: [], current: null, bet: 0, log: '', ...r.view.trial, ...patch };
  c.changed();
}

/** Исполнитель по номеру: подключение могли удалить, а герой его помнит. */
export function runnerOf(c: Ctx, id: RunnerId): Runner {
  const r = c.runners.get(id);
  if (!r) throw new Error('Это подключение удалено. Выберите, кто проверит теперь');
  return r;
}

export const message = explain;

/** Последний выбор исполнителя. Не записался — оценке это не помеха: в следующий раз выберут заново. */
export const keepChoice = (c: Ctx): Promise<void> => c.store.saveSettings(c.settings).catch((e: unknown) => { console.error('Выбор исполнителя не записался:', e); });

/** Исполнитель готов и пользователь разрешил ему читать этот продукт. */
export function allow(c: Ctx, h: Hero, by: Effort, agreed: boolean): void {
  runnerOf(c, by.runner);
  const v = c.runnerViews.find((r) => r.id === by.runner);
  if (v && v.state !== 'ready' && v.state !== 'limit') throw new Error(v.note ?? `${v.name} не готов`);
  if (h.readers.includes(by.runner)) return;
  if (!agreed) throw new Error(`Нужно ваше согласие: ${isPaper(h.type) ? 'слайды и документы' : 'код'} «${h.name}» прочитает ${v?.vendor ?? by.runner}`);
  h.readers.push(by.runner);
}

export const folders = (h: Hero): Extract<Source, { kind: 'folder' }>[] => h.sources.filter((s) => s.kind === 'folder');
