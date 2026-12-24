/** Часы двойной цены по UTC, с понедельника по пятницу. Источник: страница цен DeepSeek. Китайских праздников программа не знает, поэтому экран пишет «обычно». */
const HOURS: readonly (readonly [number, number])[] = [[1, 4], [6, 10]];
const HOST = 'api.deepseek.com';

/** Когда закончится двойная цена у сервиса с этим адресом; null — сейчас обычная или о ценах сервиса мы не знаем. */
export function peakEnd(url: string, now: number): number | null {
  let host = '';
  try { host = new URL(url).hostname; } catch { return null; }
  const t = new Date(now);
  const day = t.getUTCDay();
  if (host !== HOST || day === 0 || day === 6) return null;
  const window = HOURS.find(([from, to]) => t.getUTCHours() >= from && t.getUTCHours() < to);
  return window ? Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), window[1]) : null;
}
