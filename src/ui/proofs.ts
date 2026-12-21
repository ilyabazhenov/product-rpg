import { bare } from '../core/evidence.ts';
import type { Answer, Evidence } from '../core/types.ts';

/** Доказательства ответа: найденные исключения отдельно от того, на чём ответ держался до поиска. */
export function parts(a: Answer): { flaws: Evidence[]; rest: Evidence[]; /** Объяснение ответа — это перечень исключений, и каждое уже описано у своего места. */ listed: boolean } {
  const found = a.probe?.outcome === 'found' ? a.probe.flaws : [];
  const isFlaw = (e: Evidence): boolean => found.some((f) => f.what === e.note && f.file === e.file && f.quote === e.quote);
  const flaws = a.evidence.filter(isFlaw);
  const listed = flaws.length > 0 && flaws.length === found.length && a.why.includes(bare(flaws[0]!.note!));
  return { flaws, rest: a.evidence.filter((e) => !isFlaw(e)), listed };
}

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
