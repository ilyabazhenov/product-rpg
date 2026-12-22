import type { AppState, Effort, HeroView, Job, RunnerView, UpdateView } from '../contract/state.ts';
import { checksOf } from '../core/checks.ts';
import { POINTS, type StatLevel } from '../core/levels.ts';
import type { Answer, Answers, Judge, Stat } from '../core/types.ts';
import { T } from './texts.ts';

const DAY = 86_400_000;

/** Где на полосе из десяти делений кончаются доказанное, ранения и непроверенное. Проверок бывает меньше десяти, и каждая занимает свою долю полосы. */
export function barEnds(stat: Stat, l: StatLevel, answers: Answers): [number, number, number] {
  if (l.level === null) return [0, 0, l.na ? 0 : 10];
  const verdicts = checksOf(stat).map((c) => answers[c.id]?.verdict ?? 'unknown').filter((v) => v !== 'na');
  const sum = verdicts.reduce((a, v) => a + POINTS[v], 0);
  const end = (n: number): number => Math.round((n * 10) / verdicts.length);
  const wound = l.wounds.length ? end(sum + l.wounds.length) : l.level;
  return [l.level, wound, l.unknown ? end(sum + l.wounds.length + l.unknown) : wound];
}

export const big = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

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
/** Сколько уже длится: «8 дней», «3 недели», «2 месяца». */
export function sinceText(ms: number): string {
  const days = Math.floor(ms / DAY);
  return days < 14 ? plural(days, 'день', 'дня', 'дней') : days < 60 ? plural(Math.floor(days / 7), 'неделю', 'недели', 'недель') : plural(Math.floor(days / 30), 'месяц', 'месяца', 'месяцев');
}
/** Когда вернётся лимит: «29 декабря, 20:08». */
export const time = (iso: string): string => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
export const moment = (iso: string): string => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? iso : `${t.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${t.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`; };

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} мин${s % 60 && m < 10 ? ` ${s % 60} с` : ''}` : `${Math.floor(m / 60)} ч ${m % 60} мин`;
}
export const about = (ms: number): string => { const m = Math.max(1, Math.round(ms / 60_000)); return `около ${plural(m, 'минуты', 'минут', 'минут')}`; };

export function size(kb: number): string { return kb < 1024 ? `${Math.max(1, kb)} КБ` : kb < 1024 * 1024 ? `${Math.round(kb / 1024)} МБ` : `${(kb / 1024 / 1024).toFixed(1).replace('.', ',')} ГБ`; }

/** Домашняя папка — «~»: в пути важен конец, а не имя пользователя. */
export const tilde = (path: string): string => path.replace(/^\/Users\/[^/\s]+(?=\/|$)/, '~');
/** То же для путей внутри текста. */
export const homeless = (text: string): string => text.replace(/(?<![\w/])\/Users\/[^/\s]+(?=\/|\s|$)/g, '~');
/** Слово claude — команда, только когда его велят запустить: в «Программа claude найдена» это имя. */
const COMMANDS = /(claude update|brew install gh|gh auth login|codex login|(?<=(?:командой|запустите) )claude\b|\/login\b)/;
/** Текст подсказки по кускам: нечётные — команды терминала. */
export const commandParts = (text: string): string[] => text.split(COMMANDS);
export const shortPath = (p: string): string => p.split('/').filter(Boolean).slice(-2).join('/');

export function modelName(by: Effort, runners: readonly RunnerView[]): string {
  return runners.find((r) => r.id === by.runner)?.models.find((m) => m.id === by.model)?.name ?? by.model;
}

/** `claude-opus-5-5` → `Opus 5.5`; незнакомое имя не трогаем. */
export const fullModel = (id: string): string => {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{6,})?$/.exec(id);
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
};

export const judgeName = (j: Judge): string => (j.by === 'program' ? T.judge.program : j.by === 'trial' ? T.judge.trial : j.by === 'user' ? T.judge.user : j.by === 'owner' ? T.judge.owner : fullModel(j.model));

/** «20 декабря»: день из поля даты, без «сегодня» и «вчера». */
export const calendar = (date: string): string => new Date(`${date}T12:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

/** День по часам пользователя, ГГГГ-ММ-ДД: так его понимает поле даты. */
export const isoDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Уровень характеристики знаком: «?» — ещё не оценивали, «–» — не подходит. */
export const levelText = (l: Pick<StatLevel, 'level' | 'na'>): string => (l.na ? '–' : String(l.level ?? '?'));

export const jobOf = (jobs: readonly Job[], id: string): Job | undefined => jobs.find((j) => j.heroId === id);

/** Сколько займёт оценка: по прошлым запускам, а без них — около четырёх минут на характеристику. */
export function estimate(hero: HeroView, stats: number): number {
  const runs = hero.runs.filter((r) => r.reason === 'assess' && r.stats.length > 0).slice(-3);
  const one = runs.length ? runs.reduce((a, r) => a + r.ms / r.stats.length, 0) / runs.length : 4 * 60_000;
  return one * stats;
}

/** Записи до появления `asked` полны, если в них девять характеристик: столько их тогда оценивал исполнитель. */
const OLD_FULL = 9;

export interface Usual { from: number; to: number; runs: number }
/** Сколько минут шли такие же оценки у всех героев: тот же исполнитель, модель, усилие и число характеристик. Брошенные и со сбоем не в счёт. */
export function usual(heroes: readonly HeroView[], by: Effort, stats: number): Usual | null {
  const same = heroes.flatMap((h) => h.runs).filter((r) => r.reason === 'assess' && r.stats.length === stats && (r.asked ?? OLD_FULL) === stats
    && r.by?.runner === by.runner && r.by.model === by.model && r.by.effort === by.effort);
  const last = same.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5).map((r) => Math.max(1, Math.round(r.ms / 60_000)));
  return last.length ? { from: Math.min(...last), to: Math.max(...last), runs: last.length } : null;
}
const span = (u: Usual): string => (u.from === u.to ? about(u.to * 60_000) : `${u.from}–${plural(u.to, 'минута', 'минуты', 'минут')}`);
/** Обычное время словами; `passed` — сколько уже идёт. По одной оценке о «дольше обычного» не судим. */
export function usualText(u: Usual, passed = 0): string {
  if (u.runs === 1) return T.run.lastOne(plural(u.to, 'минута', 'минуты', 'минут'));
  return passed > u.to * 60_000 ? T.run.longer(span(u)) : T.run.usual(span(u));
}

/** Как выглядит доказательство одной строкой. */
export const uncertain = (a: Answer): boolean => a.evidence.length > 0 && a.evidence.every((e) => e.status === 'claimed');

/** Состояние раздела настроек: беду видно, не заходя внутрь. */
export interface PartNote { text: string; tone?: 'ok' | 'bad' }
const N = T.settings.note;

export function runnersNote({ runners, runnersAt }: Pick<AppState, 'runners' | 'runnersAt'>): PartNote {
  if (runners.length === 0) return runnersAt === null ? { text: N.looking } : { text: N.empty, tone: 'bad' };
  const ready = runners.filter((r) => r.state === 'ready').length;
  if (ready > 0) return { text: N.ready(ready, runners.length) };
  // Лимит вернётся сам, и начать с таким исполнителем можно.
  return runners.some((r) => r.state === 'limit') ? { text: N.limit } : { text: N.none, tone: 'bad' };
}

export function dataNote({ github, settings }: Pick<AppState, 'github' | 'settings'>): PartNote {
  const trouble = github.state !== 'ready' && github.state !== 'unknown';
  return { text: !trouble && !settings.net ? N.noNet : N.github[github.state] };
}

export function aboutNote(v: UpdateView | null): PartNote | null {
  if (!v) return null;
  const next = v.next ?? '';
  // О неудачной проверке по расписанию молчим: причина видна внутри.
  if (v.phase === 'failed' && v.failed && v.failed.at !== 'check') return { text: N.failed, tone: 'bad' };
  switch (v.phase) {
    case 'ready': return { text: N.got(next), tone: 'ok' };
    case 'found': case 'loading': case 'verifying': return { text: N.out(next) };
    case 'installing': return { text: T.updates.installing(next) };
    default: return { text: T.updates.version(v.version) };
  }
}
