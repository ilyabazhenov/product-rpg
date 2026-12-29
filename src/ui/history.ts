import type { AppState, HeroView, Job, RunRecord, SpendRun } from '../contract/state.ts';
import { join, NOTES, SOON, type Change } from '../core/cause.ts';
import { kitFor } from '../core/checks.ts';
import { SOURCES, split, START, type Step } from '../core/path.ts';
import { big, day, duration, modelName, OLD_FULL, plural, signed, time, tokensText } from './format.ts';
import { inPhrase, STAT_NAMES } from '../core/names.ts';
import { isoDay } from '../core/spend.ts';
import { decimal } from '../lang/index.ts';
import { paidText, whyText } from './spend.ts';
import { noteText, T } from './texts.ts';
import { whyHead } from './why.ts';

const L = T.log;

/** Характеристики, которые сдвинула одна причина. */
export interface Group { title: string; rows: Change[] }
/** `yours` — ваш ответ без запуска, `rules` — программа пересчитала сама. */
export type Kind = 'assess' | 'task' | 'trial' | 'yours' | 'rules';
export type Tone = 'ok' | 'bad' | 'flat' | 'up' | 'down';
/** Одно дело: оценка, задание, испытание, ответ пользователя, новые условия. */
export interface Happening {
  key: string; kind: Kind;
  /** День и время начала. Пусто — дата в файле испорчена. */
  day: string; time: string;
  /** Тот же день числом, ГГГГ-ММ-ДД: по нему находим расход. */
  date: string;
  name: string;
  /** Коротко: почему так вышло и что сдвинулось. */
  line: string;
  /** Итог справа. Пусто — его тогда не записывали. */
  result: string; tone: Tone;
  /** Кто начал. null — не узнать: запись старая. */
  who: { agent: string } | 'you' | 'program' | null;
  took: string;
  /** «Правка кода +2, другой ответ модели на тот же код −6». Пусто — причина одна, и её видно по характеристикам. */
  parts: string; groups: Group[];
  run?: RunRecord;
}

export type Book = Pick<HeroView, 'type' | 'stage' | 'off' | 'changes' | 'path' | 'runs' | 'trials' | 'tasks'>;
interface Draft { run: string | undefined; note: string; at: number; last: number; /** Дата прочиталась. */ dated: boolean; rows: Change[]; steps: Step[]; record?: RunRecord }

/** Чем заканчивается смена условий: человек видел одно изменение. */
const AFTER_RULES: readonly string[] = [NOTES.rules, NOTES.again, NOTES.form];

/** Записи, сделанные до того, как они стали помнить запуск, узнаём по времени и названию. */
const runOf = (c: Change, runs: readonly RunRecord[]): string | undefined => c.run ?? runs.find((r) => { const d = Date.parse(c.at) - Date.parse(r.at); return NOTES[r.reason] === c.note && d >= 0 && d <= r.ms; })?.id;

/** Начальная точка пути — не событие. Остальное видно, если сдвинулся уровень героя или засчитали работу. */
const alone = (s: Step): boolean => s.from !== null && s.to !== null && (s.from !== s.to || s.items.some((x) => x.own));

/** Записи одного дела — вместе, в том порядке, в каком дела начинались. */
function collect({ changes, path, runs }: Pick<Book, 'changes' | 'path' | 'runs'>): Draft[] {
  const list: Draft[] = [];
  const byRun = new Map<string, Draft>();
  let free: Draft | undefined;
  let clock = -Infinity;
  // У слитого со сменой условий своего шага пути нет. Есть — это отдельное дело, например форма, которую сохранил человек.
  const apart = new Set(path.filter((s) => s.run === undefined && s.note !== NOTES.rules).map((s) => `${s.at} ${s.note}`));
  for (const c of changes) {
    const at = Date.parse(c.at);
    // Испорченная дата: запись стоит там же, где в файле.
    if (!Number.isNaN(at)) clock = at;
    const run = runOf(c, runs);
    const near = free && (free.rows[0]!.at === c.at && free.note === c.note || (free.note === NOTES.rules && AFTER_RULES.includes(c.note) && !apart.has(`${c.at} ${c.note}`) && at - free.last < SOON));
    let d = run === undefined ? (near ? free : undefined) : byRun.get(run);
    if (!d) {
      d = { run, note: c.note, at: clock, last: clock, dated: !Number.isNaN(at), rows: [], steps: [] };
      list.push(d);
      if (run === undefined) free = d; else byRun.set(run, d);
    }
    d.rows.push(c);
    d.last = clock;
  }
  for (const s of path) {
    if (s.from === null && s.note === START) continue;
    const at = Date.parse(s.at);
    // Шаг смены условий бывает позже её записей: пересчёт сдвинул только уровень героя.
    const near = (x: Draft): boolean => x.run === undefined && x.rows.length > 0 && at >= x.at && at <= x.last + (s.note === NOTES.rules && x.note === NOTES.rules ? SOON : 0);
    // Оценку прервали в прежней версии: шаг запуск помнит, а записи уже нет.
    let d = (s.run === undefined ? undefined : byRun.get(s.run)) ?? list.find(near);
    if (!d) {
      if (!alone(s)) continue;
      d = { run: s.run, note: s.note, at, last: at, dated: true, rows: [], steps: [] };
      list.push(d);
      if (s.run !== undefined) byRun.set(s.run, d);
    }
    d.steps.push(s);
  }
  // Запуск виден всегда, даже когда ничего не сдвинул: стоит он там, где начался.
  for (const r of runs) {
    const at = Date.parse(r.at);
    const d = byRun.get(r.id);
    if (d) Object.assign(d, { record: r }, Number.isNaN(at) ? {} : { at, dated: true });
    else list.push({ run: r.id, note: NOTES[r.reason], at, last: at, dated: !Number.isNaN(at), rows: [], steps: [], record: r });
  }
  return list.sort((a, b) => a.at - b.at || 0);
}

const isFirst = (c: Change): boolean => c.from === null && !c.items;

/** Одна характеристика за одно дело — одна строка. */
function settle(rows: readonly Change[]): Change[] {
  const out = new Map<string, Change>();
  for (const c of rows) {
    const was = out.get(c.stat);
    if (!was) { out.set(c.stat, c); continue; }
    out.delete(c.stat);
    const { items, code, ...one } = join(was, c) ?? { ...c, from: c.to };
    // Причину одной из записей не знаем — не знаем и общей.
    if (one.from !== one.to) out.set(c.stat, { ...one, ...(was.items && c.items && items ? { items, ...(was.code === code && code ? { code } : {}) } : {}) });
  }
  return [...out.values()];
}

function groupsOf(rows: readonly Change[]): Group[] {
  const map = new Map<string, Change[]>();
  for (const c of rows) { const t = isFirst(c) ? L.newly : whyHead(c); map.set(t, [...(map.get(t) ?? []), c]); }
  // Сначала то, что известно.
  const late = (t: string): number => (t === L.newly ? 1 : t === T.why.unknown ? 2 : 0);
  return [...map].map(([title, list]) => ({ title, rows: list })).sort((a, b) => late(a.title) - late(b.title));
}

type Level = { from: number | null; to: number };
/** Уровень до и после: из самого запуска, а в старых записях — из пути. */
function levelOf({ record, steps }: Draft): Level | null {
  const { from, to } = record?.level ?? { from: steps[0]?.from, to: steps.at(-1)?.to };
  return from === undefined || to === undefined || to === null ? null : { from, to };
}
const shifted = (l: Level | null): boolean => l !== null && l.from !== l.to;
const levelText = ({ from, to }: Level, first: boolean): string => (from === null ? (first ? L.begun(to) : L.level(to)) : from === to ? L.same(to) : T.hero.changed(String(from), String(to)));
/** То же посреди строки: справа стоит другой итог. */
const leveled = (l: Level | null): string => (l === null || !shifted(l) ? '' : l.from === null ? L.begun(l.to) : L.moved(T.hero.changed(String(l.from), String(l.to))));

/** «Надёжность 4 → 5», а если их много — «Выросли 4, снизилась 1». */
function movedText(rows: readonly Change[]): string {
  const lost = rows.filter((c) => c.to === null).length;
  const known = rows.filter((c) => c.from !== null && c.to !== null);
  const fresh = rows.length - known.length - lost;
  if (rows.length <= 2) return rows.map((c) => (isFirst(c) ? `${STAT_NAMES[c.stat]} ${c.to}` : `${STAT_NAMES[c.stat]} ${T.hero.changed(String(c.from ?? '–'), String(c.to ?? '–'))}`)).join(', ');
  const up = known.filter((c) => c.to! > c.from!).length;
  return big([[up, L.up], [known.length - up, L.down], [fresh, L.fresh], [lost, L.lost]].flatMap(([n, f]) => (n ? [(f as (n: number) => string)(n as number)] : [])).join(', '));
}

const sentence = (...list: readonly (string | false | undefined)[]): string => list.filter((x) => !!x).map((x) => (x as string).replace(/\.$/, '')).join('. ');

/** Сколько прочли: для оценки по изменениям — файлы и ответы, для остальных — характеристики. */
function scopeOf(r: RunRecord): string {
  const { reread: x } = r;
  if (x) {
    const files = x.files === 0 ? L.still : L.files(x.files, plural(x.files, ...L.fileForms));
    // Правку могла разбирать модель: «не понадобилась» верно, только когда её не звали.
    if (x.again === 0) return x.files > 0 ? sentence(files, L.untouched) : r.input + r.output > 0 ? files : `${files}, ${L.free}`;
    return sentence(files, L.again(plural(x.again, ...L.answerForms)) + (x.kept > 0 ? `, ${plural(x.kept, ...L.keptForms)}` : ''));
  }
  const all = Math.max(r.asked ?? 0, r.stats.length);
  return r.stats.length < all ? L.part(r.stats.length, plural(all, ...L.ofForms)) : plural(r.stats.length, ...L.stats);
}

/** Что просили проверить. Итог для имени не нужен: так же зовётся и та, что ещё идёт. */
export function assessName(r: Pick<RunRecord, 'stats' | 'asked' | 'missing' | 'changes'>, hero: Pick<HeroView, 'type' | 'stage' | 'off'>): string {
  const kit = kitFor(hero);
  const n = r.asked ?? r.stats.length;
  if (r.changes || r.missing) return L.assess(r.changes ? L.onlyChanges : L.onlyMissing);
  if (n >= kit.assessed.length || (r.asked === undefined && n >= OLD_FULL)) return L.assess(L.whole);
  const one = n === 1 && r.stats[0] ? STAT_NAMES[r.stats[0]] : null;
  // «ИИ» остаётся «ИИ».
  return n === 0 ? noteText(NOTES.assess) : L.assess(one ? inPhrase(one) : plural(n, ...L.stats));
}

const PROGRAM: readonly string[] = [NOTES.rules, NOTES.again, NOTES.scale];
const KINDS: Record<RunRecord['reason'], Kind> = { assess: 'assess', rank: 'assess', recheck: 'task', trial: 'trial' };
/** Чем было дело без записи о запуске: по названию. «Перепроверка» — так задания звались раньше. */
const kindOf = (note: string): Kind => ({ [NOTES.assess]: 'assess', [NOTES.rank]: 'assess', [NOTES.recheck]: 'task', Перепроверка: 'task', [NOTES.trial]: 'trial' } as Record<string, Kind>)[note] ?? (PROGRAM.includes(note) ? 'rules' : 'yours');

/** Счёт боя и почему его не было: у старых запусков — из самого испытания, пока оно хранится. */
function fightOf(r: RunRecord, { trials }: Book): { score?: { hit: number; of: number }; refused?: string } {
  if (r.score || r.end) return r.score ? { score: r.score } : {};
  const t = trials.find((x) => x.id === r.id);
  if (!t) return {};
  const [hit, missed] = ['blocked', 'missed'].map((o) => t.attacks.filter((a) => a.outcome === o).length) as [number, number];
  return { ...(hit + missed > 0 ? { score: { hit, of: hit + missed } } : {}), ...(t.refused ? { refused: t.refused } : {}) };
}

/** Чем кончилось. В старых записях итога нет: верим только тому, что записано прямо. */
function endOf(r: RunRecord, task: string | undefined, refused: string | undefined): NonNullable<RunRecord['end']> | null {
  if (r.end) return r.end;
  if (r.reason === 'recheck') return r.accepted !== undefined || task !== undefined ? { how: 'accepted' } : null;
  if (refused) return { how: 'failed', why: refused };
  return r.stats.length > 0 || r.reason === 'rank' ? { how: 'done' } : null;
}

/** Итог, пояснение и имя одного дела. */
function tell(d: Draft, rows: readonly Change[], first: boolean, book: Book): Pick<Happening, 'name' | 'line' | 'result' | 'tone'> {
  const r = d.record;
  const level = levelOf(d);
  const moved = movedText(rows) || (shifted(level) && level!.from !== null ? L.small : '');
  const move = { result: level ? levelText(level, first) : '', tone: (level && shifted(level) && level.from !== null ? (level.to > level.from ? 'up' : 'down') : 'flat') as Tone };
  const step = d.steps.at(-1);
  if (!r) return { name: first ? L.first : step?.note === NOTES.recheck && step.title ? T.path.task(step.title) : step ? noteText(step.note, step.stage) : noteText(d.note, d.rows.at(-1)?.stage), line: first ? plural(rows.length, ...L.stats) : moved, ...move };
  // Засчитанное задание помнит запуск, на котором его приняли.
  const task = book.tasks.find((q) => q.state === 'done' && q.run === r.id)?.plan.title;
  const title = r.quest?.title ?? r.accepted ?? task ?? (step?.note === NOTES.recheck ? step.title : '');
  const name = first ? L.first : r.reason === 'assess' ? assessName(r, book) : r.reason === 'recheck' && title ? T.path.task(title) : r.reason === 'rank' && r.kinds?.pick && !r.kinds.danger ? L.picked : noteText(NOTES[r.reason]);
  const { score, refused } = fightOf(r, book);
  const end = endOf(r, task, refused);
  switch (end?.how) {
    case undefined: return { name, line: moved || L.unknown, ...(shifted(level) ? move : { result: '', tone: 'flat' }) };
    case 'accepted': return { name, line: sentence(end!.why ?? moved, shifted(level) ? leveled(level) : level ? L.stayed(level.to) : ''), result: L.accepted, tone: 'ok' };
    case 'refused': case 'failed': return { name, line: sentence(end!.why, leveled(level)), result: end!.how === 'refused' ? L.refused : L.failed, tone: 'bad' };
    case 'stopped': return { name, line: sentence(end!.why, leveled(level)), result: L.stopped, tone: 'flat' };
    case 'done':
      if (score) return { name, line: sentence(score.hit === score.of ? L.held : L.missed(plural(score.of - score.hit, ...L.errorForms)), leveled(level)), result: L.score(score.hit, score.of), tone: 'flat' };
      if (r.reason === 'assess') return { name, line: sentence(scopeOf(r), !first && moved), ...move };
      return { name, line: end!.why ?? (moved || L.unmoved), ...move };
  }
}

/** Из чего сложился сдвиг. Одну причину и так видно, если есть хоть одна характеристика. */
function partsOf(steps: readonly Step[], small: boolean): string {
  const [from, to] = [steps[0]?.from, steps.at(-1)?.to];
  if (from === undefined || from === null || to === undefined || to === null) return '';
  const parts = split(steps, to - from);
  const list = SOURCES.filter((k) => parts[k]);
  return list.length > 1 || (small && list.some((k) => k !== 'rest')) ? big(list.map((k) => `${L.parts[k]} ${signed(parts[k]!)}`).join(', ')) : '';
}

/** История героя по событиям, новые сверху. `running` — идущая работа: её сдвиги уже записаны, но показывает её верхняя строка. */
export function happenings(book: Book, now = Date.now(), running?: string): Happening[] {
  const list = collect(book);
  // Сорванный запуск до первой оценки имени у неё не отнимает.
  const start = list.find((d) => d.rows.length > 0 || d.steps.length > 0);
  return list.flatMap((d): Happening[] => {
    if (running !== undefined && d.run === running) return [];
    const rows = settle(d.rows);
    // Всё вернулось к началу дела: рассказывать не о чем.
    if (!d.record && rows.length === 0 && !d.steps.some(alone)) return [];
    const first = d === start && rows.length > 0 && rows.every(isFirst);
    const kind = d.record ? KINDS[d.record.reason] : kindOf(d.note);
    const at = d.dated ? new Date(d.at).toISOString() : null;
    return [{
      key: d.run ?? `${d.rows[0]?.at ?? d.steps.at(-1)?.at}-${d.note}`, kind, day: at ? big(day(at, now)) : '', time: at ? time(at) : '', date: at ? isoDay(d.at) : '', ...tell(d, rows, first, book),
      who: d.record ? (d.record.agent ? { agent: d.record.agent } : 'you') : kind === 'rules' ? 'program' : kind === 'yours' ? 'you' : null,
      took: d.record && d.record.ms > 0 ? duration(d.record.ms) : '', parts: partsOf(d.steps, rows.length === 0), groups: first ? [] : groupsOf(rows), ...(d.record ? { run: d.record } : {}),
    }];
  }).reverse();
}

/** Идущая работа теми же словами. null — смотреть не на что: у загрузки и важности находок своего экрана нет. */
export function liveOf(job: Job, hero: HeroView): Pick<Happening, 'kind' | 'name' | 'who'> | null {
  if (job.kind === 'download' || job.kind === 'rank') return null;
  const title = hero.tasks.find((q) => q.id === job.quest)?.plan.title;
  const { missing, changes } = hero.left ?? {};
  const name = job.kind === 'assess' ? assessName({ stats: job.stats.map((s) => s.stat), asked: job.stats.length, ...(missing ? { missing } : {}), ...(changes ? { changes } : {}) }, hero) : job.kind === 'recheck' && title ? T.path.task(title) : noteText(NOTES[job.kind]);
  return { kind: KINDS[job.kind], name, who: job.agent ? { agent: job.agent } : 'you' };
}

/** «Отвечала модель Opus, среднее усилие. Прочитано 1,3 млн токенов, из них 820 тыс. из кэша. $4,83 по подсчёту Claude Code». Пусто — модель не спрашивали. `cost` — та же проверка в «Расходе»: сумма, которую исполнитель не назвал. */
export function costText(r: RunRecord, runners: AppState['runners'], cost?: SpendRun): string {
  if (!r.by || (r.input + r.output === 0 && !cost)) return '';
  const { effort, runner } = r.by;
  const how = effort === 'default' ? '' : `, ${effort === 'none' ? T.efforts.none!.toLowerCase() : L.effort((T.efforts[effort] ?? effort).toLowerCase())}`;
  const named = r.usd !== null && r.usd > 0 && !r.unpriced;
  const usd = !named ? (cost ? sentence(big(paidText([cost])), whyText([cost])) : '') : L.usd(r.usd! < 0.01 ? L.cent : `$${decimal(r.usd!.toFixed(2))}`, runner.startsWith('api-') ? L.service : 'Claude Code');
  return sentence(L.model(modelName(r.by, runners)) + how, r.input > 0 && L.tokens(tokensText(r.input)) + (r.cached ? `, ${L.cached(tokensText(r.cached, false))}` : ''), usd);
}

const WEEK = 7 * 86_400_000;
/** «за 7 дней: 10 запусков, агенты начали 4». Пусто — запусков не было. */
export function weekText(runs: readonly RunRecord[], now = Date.now()): string {
  const last = runs.filter((r) => now - Date.parse(r.at) < WEEK);
  const agents = last.filter((r) => r.agent).length;
  return last.length === 0 ? '' : L.week(plural(last.length, ...L.runForms), agents);
}
