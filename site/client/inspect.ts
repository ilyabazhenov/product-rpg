import type { Play } from '../text/ru.play.ts';
import { one } from './dom.ts';

/** Проверка самой страницы: первые четыре ответа считает браузер посетителя. */
export function inspect(t: Play['self'], lang: string): void {
  const box = document.querySelector<HTMLElement>('[data-self-check]');
  if (!box) return;
  const set = (key: keyof Play['self']['rows'], v: 'yes' | 'no' | 'unknown', text: string): void => {
    const row = one(box, `[data-self=${key}]`);
    row.dataset.v = v;
    one(row, '.s-v').textContent = t[v];
    one(row, '.s-a').textContent = text;
  };
  const count = (): void => {
    const files = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const page = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const foreign = files.filter((f) => /^https?:/.test(f.name) && new URL(f.name).origin !== location.origin).length;
    set('foreign', foreign === 0 ? 'yes' : 'no', t.rows.foreign.a(foreign));
    const bytes = [...files, ...(page ? [page] : [])].reduce((a, f) => a + (f.decodedBodySize || 0), 0);
    if (bytes > 0) set('weight', bytes < 500_000 ? 'yes' : 'no', t.rows.weight.a(Math.round(bytes / 1000)));
    else set('weight', 'unknown', t.noData);
    const paint = performance.getEntriesByName('first-contentful-paint')[0];
    if (paint) set('paint', paint.startTime < 2000 ? 'yes' : 'no', t.rows.paint.a((paint.startTime / 1000).toLocaleString(lang, { maximumFractionDigits: 2 })));
    else set('paint', 'unknown', t.noData);
    let kept = document.cookie ? document.cookie.split(';').length : 0;
    try { kept += localStorage.length + sessionStorage.length; } catch { /* хранилище закрыто — значит, и мы в нём ничего не оставили */ }
    set('cookies', kept === 0 ? 'yes' : 'no', t.rows.cookies.a(kept));
    one(box, '[data-self-level]').textContent = t.level(box.querySelectorAll('li[data-v=yes]').length);
  };
  const run = (): void => { setTimeout(count, 300); };
  if (document.readyState === 'complete') run(); else addEventListener('load', run);
}
