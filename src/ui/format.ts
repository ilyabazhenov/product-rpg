import { gradeOf } from '../core/rank.ts';
import type { AppState, Effort, HeroView, Job, RunnerView, StatProgress, UpdateView } from '../contract/state.ts';
import { kitFor } from '../core/checks.ts';
import { isFresh, POINTS, type StatLevel } from '../core/levels.ts';
import type { Answer, Judge, Probe, Stat } from '../core/types.ts';
import { decimal, form, locale, type Forms } from '../lang/index.ts';
import { T } from './texts.ts';

const DAY = 86_400_000;
const U = T.units;

/** Где на полосе из десяти делений кончаются доказанное, ранения и непроверенное. Каждая проверка занимает долю по своему весу. Полоса — обо всех проверках, а число рядом — только об отвеченных, поэтому они могут расходиться. */
export function barEnds(h: Pick<HeroView, 'type' | 'stage' | 'answers'>, stat: Stat, l: StatLevel): [number, number, number] {
  if (l.na || isFresh(l)) return [0, 0, l.na ? 0 : 10];
  const votes = kitFor(h).of(stat).map((c) => ({ id: c.id, w: c.weight, v: h.answers[c.id]?.verdict ?? 'unknown' })).filter((x) => x.v !== 'na');
  const weigh = (f: (x: (typeof votes)[number]) => number): number => votes.reduce((a, x) => a + f(x), 0);
  const all = weigh((x) => x.w);
  const end = (n: number): number => Math.round((n * 10) / all);
  const sum = weigh((x) => x.w * POINTS[x.v]);
  // Есть что-то доказанное — хотя бы одно деление; целиком полоса полна, только когда доказано всё.
  const on = sum === 0 ? 0 : Math.max(1, Math.floor((sum * 10) / all));
  const hurt = weigh((x) => (l.wounds.includes(x.id) ? x.w : 0));
  const blank = weigh((x) => (x.v === 'unknown' ? x.w : 0));
  // Лёгкая проверка может весить меньше деления: ей оставляем хотя бы одно, и «нет» без ранения тоже.
  const top = votes.some((x) => x.v === 'no' && !l.wounds.includes(x.id)) ? 9 : 10;
  const wound = hurt ? Math.min(blank ? top - 1 : top, Math.max(on + 1, end(sum + hurt))) : on;
  return [on, wound, blank ? Math.min(top, Math.max(wound + 1, end(sum + hurt + blank))) : wound];
}

export const big = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
/** То же посреди строки. Только первая буква: в английском имена месяцев всегда с большой. */
export const small = (s: string): string => s[0]!.toLowerCase() + s.slice(1);

/** «3 места», “3 places”: число и слово в нужной форме. */
export const plural = (n: number, ...forms: Forms): string => `${n} ${form(n, forms)}`;

/** «16 ноября», “November 16”; `year` — с годом. */
const date = (t: Date, year = false): string => t.toLocaleDateString(locale(), { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) }).replace(' г.', '');
const clock = (t: Date): string => t.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** «сегодня», «вчера», «16 ноября», «3 марта 2025». */
export function day(iso: string, now = Date.now()): string {
  const t = new Date(iso);
  const start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date(now)) - start(t)) / DAY);
  if (days === 0) return U.today;
  if (days === 1) return U.yesterday;
  return date(t, t.getFullYear() !== new Date(now).getFullYear());
}
/** Сколько уже длится: «8 дней», «3 недели», «2 месяца». */
export function sinceText(ms: number): string {
  const days = Math.floor(ms / DAY);
  return days < 14 ? plural(days, ...U.days) : days < 60 ? plural(Math.floor(days / 7), ...U.weeks) : plural(Math.floor(days / 30), ...U.months);
}
/** Когда вернётся лимит: «29 декабря, 20:08». */
export const time = (iso: string): string => clock(new Date(iso));
export const moment = (iso: string): string => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? iso : `${date(t)}, ${clock(t)}`; };

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return U.seconds(s);
  const m = Math.floor(s / 60);
  return m < 60 ? U.short(m, m < 10 ? s % 60 : 0) : U.long(Math.floor(m / 60), m % 60);
}
export const about = (ms: number): string => { const m = Math.max(1, Math.round(ms / 60_000)); return U.about(plural(m, ...U.aboutMinutes)); };

export function size(kb: number): string { return kb < 1024 ? U.kb(Math.max(1, kb)) : kb < 1024 * 1024 ? U.mb(Math.round(kb / 1024)) : U.gb(decimal((kb / 1024 / 1024).toFixed(1))); }

/** «1,3 млн токенов», «820 тыс.», «940 токенов». */
export function tokensText(n: number, unit = true): string {
  const [m, k] = [n / 1_000_000, Math.round(n / 1000)];
  if (n < 1000) return unit ? plural(n, ...U.tokenForms) : String(n);
  const text = k < 1000 ? U.thousands(k) : U.millions(decimal(m < 10 ? m.toFixed(1).replace(/\.0$/, '') : String(Math.round(m))));
  return unit ? U.tokens(text) : text;
}

/** Домашняя папка — «~»: в пути важен конец, а не имя пользователя. */
export const tilde = (path: string): string => path.replace(/^\/Users\/[^/\s]+(?=\/|$)/, '~');
/** То же для путей внутри текста. */
export const homeless = (text: string): string => text.replace(/(?<![\w/])\/Users\/[^/\s]+(?=\/|\s|$)/g, '~');
/** Слово claude — команда, только когда его велят запустить: в «Программа claude найдена» это имя. */
const COMMANDS = new RegExp(`(claude mcp remove --scope user productrpg|claude update|brew install gh|gh auth login|codex login|(?<=(?:${T.commandWords.join('|')}) )claude\\b|/login\\b)`);
/** Текст подсказки по кускам: нечётные — команды терминала. */
export const commandParts = (text: string): string[] => text.split(COMMANDS);
export const shortPath = (p: string): string => p.split('/').filter(Boolean).slice(-2).join('/');

/** Файл, который читают сейчас; слова вроде «ищет по коду» — не файл. */
const stepFile = (s: StatProgress): string | null => (s.step && (s.step.includes('/') || !/\s/.test(s.step)) ? s.step : null);
/** Зачем смотрит, а не сказано — что делает. Шага ещё не было — null. */
export function stepNow(s: StatProgress): string | null {
  const file = stepFile(s);
  return s.why ?? (file ? T.run.file(shortPath(file)) : s.step);
}
/** То же вместе с проходом. */
export function stepText(s: StatProgress): string {
  const now = stepNow(s);
  if (!s.mode) return now ?? T.run.states.running;
  return now ? `${T.run.modes[s.mode]}: ${now}` : T.run.starting[s.mode];
}
/** Подсказка: строка целиком и файл. */
export const stepTip = (s: StatProgress): string => [stepText(s), stepFile(s)].filter(Boolean).join('\n');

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
export const calendar = (ymd: string): string => date(new Date(`${ymd}T12:00`));

/** «22 декабря» и для сегодняшнего дня: после «с» и «от» слова «сегодня» не поставить. */
export const dated = (iso: string): string => { const t = new Date(iso); return date(t, t.getFullYear() !== new Date().getFullYear()); };

/** День по часам пользователя, ГГГГ-ММ-ДД: так его понимает поле даты. */
export const isoDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Уровень характеристики знаком: «?» — ещё не оценивали, «–» — не подходит. */
/** «7 из 9»: на сколько проверок характеристики есть ответ. */
export const knownText = (l: Pick<StatLevel, 'level' | 'na' | 'thin' | 'total' | 'unknown'>): string => (l.na || isFresh(l) ? '' : T.hero.known(l.total - l.unknown, l.total));
export const levelText = (l: Pick<StatLevel, 'level' | 'na'>): string => (l.na ? '–' : String(l.level ?? '?'));

export const jobOf = (jobs: readonly Job[], id: string): Job | undefined => jobs.find((j) => j.heroId === id);

/** Сколько характеристик оценка уже прочла. */
export const doneOf = (job: Job): number => job.stats.filter((s) => s.state === 'done').length;
/** Доля готового, 0–1: у оценки и загрузки. У остального её не узнать. */
export const partOf = (job: Job): number | null => (job.kind === 'assess' && job.stats.length > 0 ? doneOf(job) / job.stats.length : job.done);

/** Сколько займёт оценка: по прошлым запускам, а без них — около четырёх минут на характеристику. */
/** `part` — какую долю проверок спросят, если не все. */
export function estimate(hero: HeroView, stats: number, part = 1): number {
  const runs = hero.runs.filter((r) => r.reason === 'assess' && !r.missing && !r.changes && r.stats.length > 0).slice(-3);
  const one = runs.length ? runs.reduce((a, r) => a + r.ms / r.stats.length, 0) / runs.length : 4 * 60_000;
  return one * stats * part;
}

/** Записи до появления `asked` полны, если в них девять характеристик: столько их тогда оценивал исполнитель. */
export const OLD_FULL = 9;

export interface Usual { from: number; to: number; runs: number }
/** Сколько минут шли такие же оценки у всех героев: тот же исполнитель, модель, усилие и число характеристик. Брошенные и со сбоем не в счёт. */
export function usual(heroes: readonly HeroView[], by: Effort, stats: number): Usual | null {
  const same = heroes.flatMap((h) => h.runs).filter((r) => r.reason === 'assess' && !r.missing && !r.changes && r.stats.length === stats && (r.asked ?? OLD_FULL) === stats
    && r.by?.runner === by.runner && r.by.model === by.model && r.by.effort === by.effort);
  const last = same.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5).map((r) => Math.max(1, Math.round(r.ms / 60_000)));
  return last.length ? { from: Math.min(...last), to: Math.max(...last), runs: last.length } : null;
}
/** Сколько минут шли проверки одного задания этой моделью. Со сбоем и брошенные не в счёт: у них нет характеристик. */
export function usualCheck(heroes: readonly HeroView[], by: Effort): string | null {
  const last = heroes.flatMap((h) => h.runs).filter((r) => r.reason === 'recheck' && r.stats.length > 0 && r.by?.runner === by.runner && r.by.model === by.model && r.by.effort === by.effort)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5).map((r) => Math.max(1, Math.round(r.ms / 60_000)));
  return last.length ? span({ from: Math.min(...last), to: Math.max(...last), runs: last.length }) : null;
}
/** Кто отвечал о герое последним. */
export const lastBy = (hero: Pick<HeroView, 'runs'>): Effort | null => hero.runs.filter((r) => r.by && r.reason !== 'trial' && r.stats.length > 0).at(-1)?.by ?? null;
const span = (u: Usual): string => (u.from === u.to ? about(u.to * 60_000) : `${u.from}–${plural(u.to, ...U.minutes)}`);
/** Обычное время словами; `passed` — сколько уже идёт. По одной оценке о «дольше обычного» не судим. */
export function usualText(u: Usual, passed = 0): string {
  if (u.runs === 1) return T.run.lastOne(plural(u.to, ...U.minutes));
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
  if (runners.some((r) => r.state === 'stopped')) return { text: N.stopped };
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

/** Что сказала перепроверка об опасных местах. null — опасного не находили. */
function dangerLine(p: Probe): string | null {
  // Важность посчитана — о перепроверке сказано у самой находки.
  if (p.flaws.some(gradeOf)) return null;
  const D = T.stat.danger;
  const n = (f: (x: Probe['flaws'][number]) => boolean): number => p.flaws.filter(f).length;
  const [yes, no, raw] = [n((f) => f.harm && !!f.recheck), n((f) => !f.harm && !!f.recheck), n((f) => f.harm && !f.recheck)];
  const said = [yes > 0 && D.yes(yes), no > 0 && D.no(no), raw > 0 && D.raw(raw)].filter((x) => x !== false);
  return said.length > 0 ? D.title(said.join(', ')) : null;
}

/** Чем кончился поиск исключений. С картой места считает программа, и числом мест, названных моделью, его уже не описать. */
export function huntLines(p: Probe): string[] {
  const S = T.stat;
  // Опасных мест в коде нет — говорить о них нечего.
  const spots = p.map?.total ? p.map : null;
  const said = p.outcome === 'found' ? (p.note ? S.huntKept(p.note) : null) : p.outcome === 'skipped' ? (spots && spots.left < spots.total ? S.huntCut : S.huntSkipped)(p.note ?? '') : p.minor?.length ? S.huntMinor(p.minor.length) : spots ? S.huntNone : S.huntClean(plural(p.places.length, ...S.placeForms));
  const map = spots ? S.huntMap(plural(spots.total, ...S.placeForms), spots.left > 0 ? plural(spots.left, ...S.leftForms) : null, spots.total === 1) : null;
  return [said, map, dangerLine(p)].filter((x) => x !== null);
}

/** «Хорошо для своих: 66 из 100, проверено 63%». null — герой не изучен. */
export const gradeText = (h: Pick<HeroView, 'grade' | 'level' | 'stage'>): string | null => (h.grade === null ? null
  : `${T.level.words[h.grade]}${h.grade === 'few' ? ',' : ''} ${T.level.goal[h.stage]}: ${h.level.level === null ? '' : `${T.level.of(h.level.level)}, `}${T.level.checked(h.level.checked)}`);

/** «+2», «−6». */
export const signed = (n: number): string => `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
