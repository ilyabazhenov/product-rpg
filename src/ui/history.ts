import type { HeroView, RunRecord } from '../contract/state.ts';
import { join, NOTES, SOON, type Change } from '../core/cause.ts';
import { SOURCES, split, START, type Step } from '../core/path.ts';
import { big, day, plural, signed, time } from './format.ts';
import { T } from './texts.ts';
import { whyHead } from './why.ts';

const L = T.log;

/** Характеристики, которые сдвинула одна причина. */
export interface Group { title: string; rows: Change[] }
/** Одно дело: оценка, задание, испытание, ответ пользователя, новые условия. */
export interface Happening { key: string; /** Когда началось. Пусто — дата в файле испорчена. */ when: string; name: string; /** Уровень героя словами. Пусто — его не записывали или он старше того, что отдают окну. */ level: string; /** В нём была работа. */ own: boolean; /** «Правка кода +2, другой ответ модели на тот же код −6». Пусто — причина одна, её называют группы. */ parts: string; groups: Group[]; /** Сдвинулся только уровень героя. */ small: boolean; /** Работу сдал агент: как он себя назвал. */ agent?: string }

type Book = Pick<HeroView, 'changes' | 'path' | 'runs'>;
interface Draft { run: string | undefined; note: string; at: number; last: number; /** Дата прочиталась. */ dated: boolean; rows: Change[]; steps: Step[]; /** Приняли работу по заданию, а ответ проверки остался прежним. */ accepted?: string }

/** Чем заканчивается смена условий: человек видел одно изменение. */
const AFTER_RULES: readonly string[] = [NOTES.rules, NOTES.again, NOTES.form];

/** Записи, сделанные до того, как они стали помнить запуск, узнаём по времени и названию. */
const runOf = (c: Change, runs: readonly RunRecord[]): string | undefined => c.run ?? runs.find((r) => { const d = Date.parse(c.at) - Date.parse(r.at); return NOTES[r.reason] === c.note && d >= 0 && d <= r.ms; })?.id;

/** Начальная точка пути — не событие. Остальное видно, если сдвинулся уровень героя или засчитали работу. */
const alone = (s: Step): boolean => s.from !== null && s.to !== null && (s.from !== s.to || s.items.some((x) => x.own));

/** Записи одного дела — вместе, в том порядке, в каком дела начинались. */
function collect({ changes, path, runs }: Book): Draft[] {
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
  for (const r of runs) {
    if (!r.accepted) continue;
    const d = byRun.get(r.id);
    const at = Date.parse(r.at);
    if (d) d.accepted = r.accepted;
    else list.push({ run: r.id, note: NOTES.recheck, at, last: at, dated: !Number.isNaN(at), rows: [], steps: [], accepted: r.accepted });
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

function levelOf(steps: readonly Step[], first: boolean): string {
  const [from, to] = [steps[0]?.from, steps.at(-1)?.to];
  if (from === undefined || to === undefined || to === null) return '';
  return from === null ? (first ? L.begun(to) : L.level(to)) : from === to ? L.same(to) : T.hero.changed(String(from), String(to));
}

/** Из чего сложился сдвиг. Одну причину и так видно, если есть хоть одна характеристика. */
function partsOf(steps: readonly Step[], small: boolean): string {
  const [from, to] = [steps[0]?.from, steps.at(-1)?.to];
  if (from === undefined || from === null || to === undefined || to === null) return '';
  const parts = split(steps, to - from);
  const list = SOURCES.filter((k) => parts[k]);
  return list.length > 1 || (small && list.some((k) => k !== 'rest')) ? big(list.map((k) => `${L.parts[k]} ${signed(parts[k]!)}`).join(', ')) : '';
}

/** История героя по событиям, новые сверху. */
export function happenings(book: Book, now = Date.now()): Happening[] {
  const list = collect(book);
  const agents = new Map(book.runs.flatMap((r) => (r.agent ? [[r.id, r.agent] as const] : [])));
  return list.flatMap((d, i): Happening[] => {
    const rows = settle(d.rows);
    const step = d.steps.at(-1);
    // Всё вернулось к началу дела: рассказывать не о чем.
    const quiet = rows.length === 0 && !d.steps.some(alone);
    if (quiet && !d.accepted) return [];
    const begins = i === 0 && rows.length > 0 && rows.every(isFirst);
    const name = begins ? L.first(plural(rows.length, ...L.stats)) : d.accepted ? T.path.task(d.accepted) : step?.note === NOTES.recheck && step.title ? T.path.task(step.title) : step?.note ?? d.note;
    return [{
      key: d.run ?? `${d.rows[0]?.at ?? step?.at}-${d.note}`, name, own: d.accepted !== undefined || d.steps.some((s) => s.items.some((x) => x.own)), level: quiet ? L.accepted : levelOf(d.steps, i === 0), parts: quiet ? '' : partsOf(d.steps, rows.length === 0),
      when: d.dated ? `${big(day(new Date(d.at).toISOString(), now))}, ${time(new Date(d.at).toISOString())}` : '', groups: begins ? [] : groupsOf(rows), small: rows.length === 0 && !quiet, ...(d.run && agents.has(d.run) ? { agent: agents.get(d.run)! } : {}),
    }];
  }).reverse();
}
