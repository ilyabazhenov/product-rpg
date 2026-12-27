import { lang } from '../lang/index.ts';
import type { Evidence, Verdict } from './types.ts';
import { W } from './words/index.ts';

const U = W.usage;

/** Что владелец знает о пользователях: в коде этого нет. Пустое число — «не знаю», а не ноль. */
export interface Usage {
  /** Делает для себя: проверки о чужих людях не подходят. Не вопрос формы: программа ставит по ступени героя. */
  own: boolean;
  /** Бесплатный по замыслу. */
  free: boolean;
  /** В скольких из последних четырёх недель пользовался сам: только «для себя». */
  weeks: number | null;
  /** Посторонние, сделавшие главное действие за 30 дней. */
  active: number | null;
  /** Оплаты за 90 дней. */
  paid: number | null;
  /** Начали 30–60 дней назад и сколько из них были на прошлой неделе. */
  started: number | null;
  returned: number | null;
  /** На какой день числа, ГГГГ-ММ-ДД. */
  at: string | null;
  from: string;
}

export const EMPTY_USAGE: Usage = { own: false, free: false, weeks: null, active: null, paid: null, started: null, returned: null, at: null, from: '' };

const COUNTS = ['weeks', 'active', 'paid', 'started', 'returned'] as const;
export const USAGE_MAX = 1_000_000_000;
export const USAGE_TEXT = 200;
const DAY = 86_400_000;

/** Номер дня по календарю: часы и часовой пояс на срок не влияют. */
function dayOf(date: string): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date);
  if (!m) return null;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.toISOString().slice(0, 10) === date ? t.getTime() / DAY : null;
}
const today = (now: number): number => { const d = new Date(now); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** «16.11.2026», а в английском — месяц словом: цифрами его путают с днём. */
const shown = (date: string): string => { const [y, m, d] = date.split('-'); return lang() === 'ru' ? `${d}.${m}.${y}` : `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`; };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Форма из окна или из файла. Не та по виду — null: лишние поля отбрасываем. */
export function readUsage(v: unknown): Usage | null {
  if (!isObj(v) || typeof v.own !== 'boolean' || typeof v.free !== 'boolean') return null;
  if (!COUNTS.every((k) => v[k] === null || typeof v[k] === 'number')) return null;
  if (typeof v.from !== 'string' || (v.at !== null && typeof v.at !== 'string')) return null;
  const u = v as unknown as Usage;
  return {
    own: u.own, free: u.free, weeks: u.weeks, active: u.active, paid: u.paid, started: u.started, returned: u.returned,
    at: u.at, from: u.from.trim(),
  };
}

/** Числа, которые сейчас спрашивают: у продукта для себя — свои недели, у остальных — чужие люди. */
const asked = (u: Usage): (typeof COUNTS)[number][] => (u.own ? ['weeks'] : ['active', ...(u.free ? [] : ['paid' as const]), 'started', 'returned']);

/** Что не так в форме: поле → что исправить. */
export function usageErrors(u: Usage, now: number): Partial<Record<keyof Usage, string>> {
  const out: Partial<Record<keyof Usage, string>> = {};
  for (const k of COUNTS) {
    const n = u[k];
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > USAGE_MAX)) out[k] = U.whole;
  }
  if (!out.weeks && u.weeks !== null && u.weeks > 4) out.weeks = U.weeks;
  if (!out.returned && !out.started && u.returned !== null) {
    if (u.started === null) out.started = U.started;
    else if (u.returned > u.started) out.returned = U.returned;
  }
  if (u.at !== null && dayOf(u.at) === null) out.at = U.noDate;
  if (!out.at && u.at !== null && dayOf(u.at)! > today(now)) out.at = U.future;
  if (!out.at && u.at === null && asked(u).some((k) => u[k] !== null)) out.at = U.when;
  if (u.from.length > USAGE_TEXT) out.from = U.long(USAGE_TEXT);
  return out;
}

/** Последний день, который знает календарь: о будущем не судим, часы могли перевести. */
const END = 8.64e15 - DAY;

/** Форма из файла: негодное поле становится пустым, остальные целы. */
export function savedUsage(v: unknown): Usage | null {
  const u = readUsage(v);
  if (!u) return null;
  const bad = Object.keys(usageErrors(u, END)) as (keyof Usage)[];
  return { ...u, ...Object.fromEntries(bad.map((k) => [k, k === 'from' ? '' : null])) };
}

export const isBlank = (u: Usage): boolean => !u.free && u.at === null && u.from === '' && COUNTS.every((k) => u[k] === null);

export interface Word { verdict: Verdict; why: string; evidence: Evidence[] }

/** Отвечает только форма. */
export const OWNER_CHECKS: readonly string[] = ['Ц4', 'Ц5', 'Ц9'];
/** Не подходят продукту, который делают для себя. */
const NOT_OWN = ['Ц4', 'Ц7', 'Ц9'] as const;

/** Проверки, о которых исполнителя не спрашивают: ответ уже дала форма. */
export const ownerOnly = (id: string, u: Usage | null): boolean => OWNER_CHECKS.includes(id) || (u?.own === true && (NOT_OWN as readonly string[]).includes(id));

const word = (verdict: Verdict, why: string, evidence: Evidence[] = []): Word => ({ verdict, why, evidence });

/**
 * Ответы, которые следуют из формы. Порог не взят — «нет»; числа нет, оно устарело или продукт ещё не вышел — «неизвестно».
 * Формы нет — и ответов нет.
 */
export function usageAnswers(u: Usage | null, o: { unreleased: boolean; now: number }): Record<string, Word> {
  if (!u) return {};
  const age = u.at === null ? null : today(o.now) - (dayOf(u.at) ?? 0);
  const said = (text: string): Evidence[] => [{ kind: 'record', output: text, ...(u.at ? { date: u.at } : {}), status: 'claimed', note: u.from ? U.source(u.from) : U.noSource }];
  /** Чужим пользоваться нечем, пока продукт не вышел. */
  const count = (n: number | null, days: number, what: string, enough: (n: number) => Word): Word => {
    if (o.unreleased && !u.own) return word('unknown', U.unreleased);
    if (n === null) return word('unknown', U.missing(what));
    // День запаса — на переезд через часовые пояса.
    if (age !== null && age < -1) return word('unknown', U.ahead(shown(u.at!)), said(String(n)));
    if (age === null || age > days) return word('unknown', U.old(u.at && shown(u.at), days), said(String(n)));
    return enough(n);
  };
  const out: Record<string, Word> = {};
  if (u.own) for (const id of NOT_OWN) out[id] = word('na', U.own);
  else {
    out['Ц4'] = count(u.active, 30, U.active, (n) => word(n >= 5 ? 'yes' : 'no', U.activeWhy(n), said(U.activeSaid(n))));
    out['Ц9'] = u.free ? word('na', U.free) : count(u.paid, 90, U.paid, (n) => word(n >= 3 ? 'yes' : 'no', U.paidWhy(n), said(U.paidSaid(n))));
  }
  out['Ц5'] = u.own
    ? count(u.weeks, 30, U.mine, (n) => word(n >= 3 ? 'yes' : 'no', U.mineWhy(n), said(U.mineSaid(n))))
    : count(u.started === null || u.returned === null ? null : u.started, 30, U.back, (n) => {
      const text = said(U.backSaid(n, u.returned!));
      if (n < 10) return word('unknown', U.backFew(n), text);
      return word(u.returned! * 3 >= n ? 'yes' : 'no', U.backWhy(u.returned!, n), text);
    });
  return out;
}
