import { isFlawList } from '../core/refute.ts';
import type { Answer, Evidence, Flaw } from '../core/types.ts';
import { T } from './texts.ts';

/** Опасно ли место и почему: слова отдельной перепроверки. Обычная мелочь без неё пометки не получает. */
export const harmText = (f: Flaw): string | null => (f.recheck ? (f.harm ? T.stat.harm : T.stat.harmless)(f.recheck.why) : f.harm ? T.stat.harmRaw : null);

/** Доказательства ответа: найденные исключения отдельно от того, на чём ответ держался до поиска. */
export function parts(a: Answer): { flaws: (Evidence & { harm: string | null })[]; rest: Evidence[]; /** Объяснение ответа — это перечень исключений, и каждое уже описано у своего места. */ listed: boolean } {
  const found = a.probe?.outcome === 'found' ? a.probe.flaws : [];
  const flawOf = (e: Evidence): Flaw | undefined => found.find((f) => f.what === e.note && f.file === e.file && f.quote === e.quote);
  const flaws = a.evidence.flatMap((e) => { const f = flawOf(e); return f ? [{ ...e, harm: harmText(f) }] : []; });
  const listed = flaws.length > 0 && flaws.length === found.length && isFlawList(a.why);
  return { flaws, rest: a.evidence.filter((e) => !flawOf(e)), listed };
}

/** Все исключения ответа, даже те, чьи цитаты не вошли в доказательства. `listed` — объяснение ответа и есть их перечень. */
export function flawsOf(a: Answer | undefined): { flaws: Flaw[]; listed: boolean } {
  const flaws = a?.probe?.outcome === 'found' ? a.probe.flaws : [];
  return { flaws, listed: flaws.length > 0 && isFlawList(a!.why) };
}

/** Чего о причине отказа ещё не сказано в самих проверках: одно и то же дважды не показываем. */
export const restOf = (reason: string, whys: readonly string[]): string => whys.reduce((s, w) => (w ? s.replace(w, '') : s), reason).replace(/\s+/g, ' ').trim();

const indent = (l: string): number => l.length - l.trimStart().length;
/** Цитату модель начинает с первого слова, а дальше оставляет отступы файла: без правки вторая строка улетает вправо. Меняются только пробелы. */
export function aligned(quote: string): string {
  const [first = '', ...rest] = quote.split('\n');
  const rows = rest.filter((l) => l.trim());
  if (rows.length === 0) return quote.trim();
  const least = Math.min(...rows.map(indent));
  // Отступ первой строки на месте — просто сдвигаем всё к краю.
  if (indent(first) > 0) { const cut = Math.min(indent(first), least); return [first, ...rest].map((l) => l.slice(cut)).join('\n').trimEnd(); }
  const inside = /[{([:]$/.test(first.trimEnd()) && !/^[\])}]/.test(rows.find((l) => indent(l) === least)!.trimStart());
  return [first, ...rest.map((l) => (l.trim() ? (inside && least > 0 ? '  ' : '') + l.slice(least) : ''))].join('\n').trimEnd();
}
