import { headline, type Change } from '../core/cause.ts';
import { big, day, plural } from './format.ts';
import { T } from './texts.ts';

const W = T.why;
/** «проверка стала строже и изменились файлы». */
const reason = (c: Change): string => { if (c.stage) return W.staged; if (c.items?.length === 0) return W.weight; const h = headline(c); return h.wait ? W.wait : [...new Set(h.causes.map((x) => W.main[x]))].join(W.and); };

/** «Было 6, стало 3: проверка стала строже». */
export const whyTitle = (c: Change): string => `${W.move(c.from, c.to)}: ${reason(c)}`;
/** «Сегодня. Файлы с прошлой проверки не менялись». */
export const whyUnder = (c: Change): string => [big(day(c.at)), ...(c.code ? [W.code[c.code]] : [])].join('. ');
export const answersOf = (n: number): string => plural(n, ...W.answers);

/** Строка истории: «Проверка стала строже: 3 ответа из 4. Файлы с прошлой проверки не менялись». */
export function whyLine(c: Change): string {
  if (!c.items) return W.unknown;
  if (c.items.length === 0) return big(reason(c));
  const { causes, count, total } = headline(c);
  // «Изменились файлы» и «связанные файлы менялись» — одно и то же.
  const code = c.code === 'touched' && causes.includes('code') ? undefined : c.code;
  const many = count === 0 || count === total ? answersOf(total) : W.of(answersOf(count), total);
  return `${big(reason(c))}: ${many}${code ? `. ${W.code[code]}` : ''}`;
}
