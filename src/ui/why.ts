import { headline, type Change } from '../core/cause.ts';
import { day, plural } from './format.ts';
import { T } from './texts.ts';

const W = T.why;
const big = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
/** «проверка стала строже и изменился код». */
const reason = (c: Change): string => { const h = headline(c); return h.wait ? W.wait : [...new Set(h.causes.map((x) => W.main[x]))].join(W.and); };

/** «Было 6, стало 3: проверка стала строже». */
export const whyTitle = (c: Change): string => `${W.move(c.from, c.to)}: ${reason(c)}`;
/** «Сегодня. Код с прошлой проверки не менялся». */
export const whyUnder = (c: Change): string => [big(day(c.at)), ...(c.code ? [W.code[c.code]] : [])].join('. ');
export const answersOf = (n: number): string => plural(n, ...W.answers);

/** Строка истории: «Проверка стала строже: 3 ответа из 4. Код с прошлой проверки не менялся». */
export function whyLine(c: Change): string {
  if (!c.items?.length) return W.unknown;
  const { causes, count, total } = headline(c);
  // «Изменился код» и «связанный код менялся» — одно и то же.
  const code = c.code === 'touched' && causes.includes('code') ? undefined : c.code;
  const many = count === 0 || count === total ? answersOf(total) : W.of(answersOf(count), total);
  return `${big(reason(c))}: ${many}${code ? `. ${W.code[code]}` : ''}`;
}
