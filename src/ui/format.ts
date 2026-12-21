import type { Effort, HeroView, Job, RunnerView } from '../contract/state.ts';
import type { Answer, Judge } from '../core/types.ts';
import { T } from './texts.ts';

const DAY = 86_400_000;

export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? one : d > 1 && d < 5 && (h < 12 || h > 14) ? few : many}`;
}

/** «сегодня», «вчера», «16 ноября», «3 марта 2025». */
export function day(iso: string, now = Date.now()): string {
  const t = new Date(iso);
  const start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date(now)) - start(t)) / DAY);
  if (days === 0) return 'сегодня';
  if (days === 1) return 'вчера';
  return t.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(t.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) }).replace(' г.', '');
}
/** Когда вернётся лимит: «29 декабря, 20:08». */
export const moment = (iso: string): string => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? iso : `${t.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${t.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`; };

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} мин${s % 60 && m < 10 ? ` ${s % 60} с` : ''}` : `${Math.floor(m / 60)} ч ${m % 60} мин`;
}
export const about = (ms: number): string => { const m = Math.max(1, Math.round(ms / 60_000)); return `около ${plural(m, 'минуты', 'минут', 'минут')}`; };

export function size(kb: number): string { return kb < 1024 ? `${Math.max(1, kb)} КБ` : kb < 1024 * 1024 ? `${Math.round(kb / 1024)} МБ` : `${(kb / 1024 / 1024).toFixed(1).replace('.', ',')} ГБ`; }

export const shortPath = (p: string): string => p.split('/').filter(Boolean).slice(-2).join('/');

export function modelName(by: Effort, runners: readonly RunnerView[]): string {
  return runners.find((r) => r.id === by.runner)?.models.find((m) => m.id === by.model)?.name ?? by.model;
}

/** `claude-opus-5-5` → `Opus 5.5`; незнакомое имя не трогаем. */
export const fullModel = (id: string): string => {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{6,})?$/.exec(id);
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
};

export const judgeName = (j: Judge): string => (j.by === 'program' ? T.judge.program : j.by === 'trial' ? T.judge.trial : j.by === 'user' ? T.judge.user : fullModel(j.model));

export const jobOf = (jobs: readonly Job[], id: string): Job | undefined => jobs.find((j) => j.heroId === id);

/** Сколько займёт оценка: по прошлым запускам, а без них — около четырёх минут на характеристику. */
export function estimate(hero: HeroView, stats: number): number {
  const runs = hero.runs.filter((r) => r.reason === 'assess' && r.stats.length > 0).slice(-3);
  const one = runs.length ? runs.reduce((a, r) => a + r.ms / r.stats.length, 0) / runs.length : 4 * 60_000;
  return one * stats;
}

/** Как выглядит доказательство одной строкой. */
export const uncertain = (a: Answer): boolean => a.evidence.length > 0 && a.evidence.every((e) => e.status === 'claimed');
