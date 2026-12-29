/** Когда сверяли таблицу с сайтами сервисов. Перед выпуском сверьте снова: platform.claude.com, developers.openai.com, api-docs.deepseek.com. */
export const PRICES_AT = '2026-12-29';

/** Долларов за миллион токенов. `cached` нет — вход из кэша стоит как обычный. */
export interface Price { input: number; cached?: number; output: number }
/** Дороже миллион токенов не бывает: такое число — опечатка. */
const TOP = 10_000;
/** Сколько своих цен храним. */
export const OWN_PRICES = 100;
const isSum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= TOP;
export const isPrice = (v: unknown): v is Price => { const p = v as Record<string, unknown> | null; return typeof p === 'object' && p !== null && isSum(p.input) && isSum(p.output) && (p.cached === undefined || isSum(p.cached)); };
/** Только сами числа: лишнее в настройки не попадёт. */
export const priceIn = (p: Price): Price => ({ input: p.input, ...(p.cached === undefined ? {} : { cached: p.cached }), output: p.output });
export type Service = 'anthropic' | 'openai' | 'deepseek';

interface Row extends Price {
  service: Service;
  models: readonly string[];
  /** С какого дня действует, UTC. Нет — с самого начала. Цена сменилась — добавьте строку, старую не правьте: прошлые дни считаются по ней. */
  since?: string;
  /** Запись в кэш на пять минут. Claude Code кладёт туда всё, что взял не из кэша. */
  write?: number;
  /** Во сколько раз дороже в часы пик. */
  peak?: number;
}
const row = (service: Service, models: string, input: number, cached: number, output: number, more: Pick<Row, 'since' | 'write' | 'peak'> = {}): Row => ({ service, models: models.split(' '), input, cached, output, ...more });

const ROWS: readonly Row[] = [
  row('anthropic', 'claude-fable-5-2', 8, 0.2, 40, { write: 10 }),
  row('anthropic', 'claude-fable-5-1', 10, 0.25, 50, { write: 12.5 }),
  row('anthropic', 'claude-fable-5', 10, 1, 50, { write: 12.5 }),
  row('anthropic', 'claude-opus-5-6 claude-opus-5-5', 4, 0.2, 20, { write: 5 }),
  row('anthropic', 'claude-opus-5 claude-opus-4-8 claude-opus-4-7 claude-opus-4-6 claude-opus-4-5', 5, 0.5, 25, { write: 6.25 }),
  row('anthropic', 'claude-sonnet-5-6 claude-sonnet-5-5', 2, 0.1, 10, { write: 2.5 }),
  row('anthropic', 'claude-sonnet-5', 2, 0.2, 10, { write: 2.5 }),
  row('anthropic', 'claude-sonnet-4-6 claude-sonnet-4-5', 3, 0.3, 15, { write: 3.75 }),
  // Запросы длиннее 100 тысяч токенов впятеро дороже, но длину каждого запись не хранит.
  row('anthropic', 'claude-haiku-5-5', 0.1, 0.01, 0.5, { write: 0.125 }),
  row('anthropic', 'claude-haiku-4-5', 1, 0.1, 5, { write: 1.25 }),
  // У OpenAI дороже запросы длиннее 272 тысяч токенов: их тоже не отличить.
  row('openai', 'gpt-6.3-astra gpt-6.2-astra', 8, 0.4, 40),
  row('openai', 'gpt-6-astra', 10, 1, 50),
  row('openai', 'gpt-6.2-sol gpt-6.1-sol', 2, 0.1, 10),
  row('openai', 'gpt-6-sol', 2, 0.2, 10),
  row('openai', 'gpt-6.1-terra', 1, 0.05, 5),
  row('openai', 'gpt-6-luna', 0.1, 0.01, 0.5),
  row('openai', 'gpt-5.6-sol gpt-5.5', 5, 0.5, 30),
  row('openai', 'gpt-5.6-terra', 2, 0.2, 12),
  row('openai', 'gpt-5.6-luna', 0.2, 0.02, 1.2),
  row('openai', 'gpt-5.4', 2.5, 0.25, 15),
  row('openai', 'gpt-5.4-mini', 0.75, 0.075, 4.5),
  row('openai', 'gpt-5.3-codex gpt-5.2', 1.75, 0.175, 14),
  row('openai', 'gpt-5.1', 1.25, 0.125, 10),
  row('deepseek', 'deepseek-flash deepseek-v4-flash deepseek-v4-flash-vision-exp', 0.15, 0.003, 0.6, { peak: 2 }),
  row('deepseek', 'deepseek-v4-pro', 0.66, 0.022, 1.98, { peak: 2 }),
];

/** Как модель зовут при выборе в Claude Code. Точное имя старые записи не хранят. Цена у новой модели другая — здесь нужна дата, как у `since`, иначе пересчитаются прошлые дни. */
const ALIASES: Readonly<Record<string, string>> = { fable: 'claude-fable-5-2', opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' };
const HOSTS: Readonly<Record<string, Service>> = { 'api.anthropic.com': 'anthropic', 'api.openai.com': 'openai', 'api.deepseek.com': 'deepseek' };
/** Чьи это цены: по узлу адреса. null — сервиса в таблице нет. */
export const serviceOf = (host: string): Service | null => (Object.hasOwn(HOSTS, host) ? HOSTS[host]! : null);

/** Имя без пометок: `opus[1m]`, `claude-haiku-4-5-20251001`, `gpt-5.4-2026-03-05`. */
function plain(model: string): string {
  const name = model.replace(/\[[^\]]*\]$/, '').replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  return Object.hasOwn(ALIASES, name) ? ALIASES[name]! : name;
}

/** Цена, которая действовала в этот момент. null — модели в таблице нет. */
export function priceAt(service: Service, model: string, at: number, rows: readonly Row[] = ROWS): Row | null {
  const name = plain(model);
  const from = (r: Row): number => (r.since ? Date.parse(r.since) : -Infinity);
  return rows.filter((r) => r.service === service && r.models.includes(name) && from(r) <= at).sort((a, b) => from(b) - from(a))[0] ?? null;
}
export type { Row as PriceRow };

/** Часы пик DeepSeek, UTC, по будням. Китайских праздников программа не знает. */
const PEAK = [[1, 4], [6, 10]] as const;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Какая доля времени пришлась на часы пик: когда шёл каждый вопрос, запись не знает. */
export function peakShare(at: number, ms: number): number {
  const end = at + Math.max(ms, 1);
  let hit = 0;
  for (let day = Math.floor(at / DAY) * DAY; day < end; day += DAY) {
    const week = new Date(day).getUTCDay();
    if (week === 0 || week === 6) continue;
    for (const [a, b] of PEAK) hit += Math.max(0, Math.min(end, day + b * HOUR) - Math.max(at, day + a * HOUR));
  }
  return hit / (end - at);
}
