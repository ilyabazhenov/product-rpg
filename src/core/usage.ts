import type { Evidence, Verdict } from './types.ts';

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
const ru = (date: string): string => date.split('-').reverse().join('.');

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
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > USAGE_MAX)) out[k] = 'Нужно целое число от 0';
  }
  if (!out.weeks && u.weeks !== null && u.weeks > 4) out.weeks = 'Недель было четыре';
  if (!out.returned && !out.started && u.returned !== null) {
    if (u.started === null) out.started = 'Укажите, сколько начали';
    else if (u.returned > u.started) out.returned = 'Вернулось больше, чем начали';
  }
  if (u.at !== null && dayOf(u.at) === null) out.at = 'Такой даты нет';
  if (!out.at && u.at !== null && dayOf(u.at)! > today(now)) out.at = 'Этот день ещё не наступил';
  if (!out.at && u.at === null && asked(u).some((k) => u[k] !== null)) out.at = 'Укажите, на какой день числа';
  if (u.from.length > USAGE_TEXT) out.from = `Не длиннее ${USAGE_TEXT} знаков`;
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
  const said = (text: string): Evidence[] => [{ kind: 'record', output: text, ...(u.at ? { date: u.at } : {}), status: 'claimed', note: u.from ? `источник: ${u.from}` : 'источник не указан' }];
  /** Чужим пользоваться нечем, пока продукт не вышел. */
  const count = (n: number | null, days: number, what: string, enough: (n: number) => Word): Word => {
    if (o.unreleased && !u.own) return word('unknown', 'Продукт ещё не выходил: пользоваться пока нечем');
    if (n === null) return word('unknown', `Не указано, ${what}`);
    // День запаса — на переезд через часовые пояса.
    if (age !== null && age < -1) return word('unknown', `Числа на ${ru(u.at!)}, а этот день ещё не наступил: проверьте дату`, said(String(n)));
    if (age === null || age > days) return word('unknown', `Числа${u.at ? ` на ${ru(u.at)}` : ''} старше ${days} дней: обновите их`, said(String(n)));
    return enough(n);
  };
  const out: Record<string, Word> = {};
  if (u.own) for (const id of NOT_OWN) out[id] = word('na', 'Вы делаете продукт для себя');
  else {
    out['Ц4'] = count(u.active, 30, 'сколько людей пользовались за 30 дней', (n) => word(n >= 5 ? 'yes' : 'no', `Пользовались за 30 дней: ${n}. Нужно не меньше 5`, said(`посторонних за 30 дней: ${n}`)));
    out['Ц9'] = u.free ? word('na', 'Продукт бесплатный по замыслу') : count(u.paid, 90, 'сколько оплат было за 90 дней', (n) => word(n >= 3 ? 'yes' : 'no', `Оплат за 90 дней: ${n}. Нужно не меньше 3`, said(`оплат за 90 дней: ${n}`)));
  }
  out['Ц5'] = u.own
    ? count(u.weeks, 30, 'в скольких неделях вы им пользовались', (n) => word(n >= 3 ? 'yes' : 'no', `Вы пользовались в неделях: ${n} из 4. Нужно не меньше 3`, said(`недель из последних четырёх: ${n}`)))
    : count(u.started === null || u.returned === null ? null : u.started, 30, 'сколько людей начали 30–60 дней назад и сколько из них вернулись', (n) => {
      const text = said(`начали 30–60 дней назад: ${n}, из них были на прошлой неделе: ${u.returned!}`);
      if (n < 10) return word('unknown', `Начали 30–60 дней назад: ${n}. По такому числу судить рано, нужно от 10`, text);
      return word(u.returned! * 3 >= n ? 'yes' : 'no', `Вернулись на прошлой неделе: ${u.returned!} из ${n}. Нужна хотя бы треть`, text);
    });
  return out;
}
