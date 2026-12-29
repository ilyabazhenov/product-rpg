import { headline, NOTES, type Cause, type Change } from '../core/cause.ts';
import { isReset } from '../core/path.ts';
import { big, day, plural } from './format.ts';
import { T } from './texts.ts';

const W = T.why;
/** «проверка стала строже и изменились файлы». */
const reason = (c: Change): string => { if (c.note === NOTES.scale) return W.scaled; if (isReset(c)) return W.staged; if (c.items?.length === 0) return W.weight; const h = headline(c); return h.wait ? W.wait : [...new Set(h.causes.map((x) => W.main[x]))].join(W.and); };

/** «Было 6, стало 3: проверка стала строже». */
export const whyTitle = (c: Change): string => `${W.move(c.from, c.to)}: ${reason(c)}`;
/** «Сегодня. Файлы с прошлой проверки не менялись». */
export const whyUnder = (c: Change): string => [big(day(c.at)), ...(c.code ? [W.code[c.code]] : [])].join('. ');
export const answersOf = (n: number): string => plural(n, ...W.answers);

// «Изменились файлы» и «связанные файлы менялись» — одно и то же.
const codeOf = (c: Change): Change['code'] => (c.code === 'touched' && headline(c).causes.includes('code') ? undefined : c.code);

const MODEL: readonly Cause[] = ['split', 'missed', 'judge', 'again'];
/** Причина для нескольких характеристик сразу: «Модель ответила иначе, файлы не менялись». О файлах — только рядом с мнением модели: новые условия и данные объясняют себя сами. */
export function whyHead(c: Change): string {
  if (!c.items) return W.unknown;
  const code = headline(c).causes.some((x) => MODEL.includes(x)) ? codeOf(c) : undefined;
  return `${big(reason(c))}${code ? `, ${W.files[code]}` : ''}`;
}

/** Полная строка об одной характеристике: «Проверка стала строже: 3 ответа из 4. Файлы с прошлой проверки не менялись». */
export function whyLine(c: Change): string {
  if (!c.items) return W.unknown;
  if (c.items.length === 0) return big(reason(c));
  const { count, total } = headline(c);
  const code = codeOf(c);
  const many = count === 0 || count === total ? answersOf(total) : W.of(answersOf(count), total);
  return `${big(reason(c))}: ${many}${code ? `. ${W.code[code]}` : ''}`;
}
