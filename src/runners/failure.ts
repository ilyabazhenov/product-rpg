import { RunnerError } from './types.ts';

/** Общее для всех исполнителей. */
export const LATE = 'Исполнитель не ответил вовремя. Повторите или выберите модель побыстрее';
export const UNFIT = 'Исполнитель ответил не по форме. Повторите или выберите другую модель';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNITS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000 };

/** Насколько часы в этом поясе впереди UTC в этот момент. */
function ahead(at: number, zone: string | undefined): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(at / 1000) * 1000;
}

/** Когда вернётся лимит: «resets 3pm (Europe/Moscow)», «try again at Dec 29th, 2026 8:08 PM», «in 2 hours». Не разобрали — null: неверное время хуже никакого. */
export function untilOf(text: string, now = Date.now()): string | null {
  const stamp = /\|\s*(\d{10})\b/.exec(text);
  if (stamp) return new Date(Number(stamp[1]) * 1000).toISOString();
  const tail = /(?:try again|resets?)\s+(.{2,80})/i.exec(text)?.[1];
  if (!tail) return null;
  const wait = /^in\s+((?:\d+\s*(?:days?|hours?|hrs?|minutes?|mins?|[dhm])\b[\s,]*(?:and\s+)?)+)/i.exec(tail);
  if (wait) return new Date(now + [...wait[1]!.matchAll(/(\d+)\s*([dhm])/gi)].reduce((a, m) => a + Number(m[1]) * UNITS[m[2]!.toLowerCase()]!, 0)).toISOString();
  const m = /^(?:at\s+|on\s+)?(?:([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?:,?\s+at|,)?\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)?\b(?:\s*\(([\w+/-]+)\))?/i.exec(tail);
  if (!m || (!m[5] && !m[6])) return null;
  const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : null;
  if (month === -1) return null;
  try {
    const here = new Date(now + ahead(now, m[7]));
    const hour = m[6] ? (Number(m[4]) % 12) + (m[6].toLowerCase() === 'pm' ? 12 : 0) : Number(m[4]);
    const wall = (years: number, days: number): number => Date.UTC(m[3] ? Number(m[3]) : here.getUTCFullYear() + years, month ?? here.getUTCMonth(), (m[2] ? Number(m[2]) : here.getUTCDate()) + days, hour, Number(m[5] ?? 0));
    const utc = (w: number): number => w - ahead(w - ahead(w, m[7]), m[7]);
    const first = utc(wall(0, 0));
    if (first > now || m[3]) return new Date(first).toISOString();
    return new Date(utc(month === null ? wall(0, 1) : wall(1, 0))).toISOString();
  } catch { return null; }
}

/** Текст ошибки программы → что случилось для пользователя. */
export function failure(program: string, raw: string): RunnerError {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (/(usage|session|weekly|rate|opus|sonnet|your|request) limit|hit your|limit reached|quota|too many requests|\b429\b/i.test(text)) {
    return new RunnerError('limit', `Лимит ${program} исчерпан`, untilOf(text));
  }
  if (/not logged in|\/login|please (?:log|sign) in|invalid api key|authentication|unauthori[sz]ed|\b401\b|expired/i.test(text)) {
    return new RunnerError('login', `В ${program} не выполнен вход. Запустите ${program} в терминале, войдите и повторите`);
  }
  if (/unknown option|unexpected argument|unrecognized|unknown (?:configuration|field|feature)/i.test(text)) {
    return new RunnerError('old', `Эта версия ${program} не знает нужного запрета. Обновите её`);
  }
  return new RunnerError('failed', `${program} прервал работу. Повторите, а если не поможет, запустите ${program} в терминале: там видно, что ему мешает${text ? `. Он ответил: ${text.slice(0, 300)}` : ''}`);
}
