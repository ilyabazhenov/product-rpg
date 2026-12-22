import { join } from 'node:path';
import { isCode, OFFICE_HEAD, originalOf, placeAt } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import { HIDDEN } from './office.ts';
import { MAYBE, secretIn } from './secrets.ts';
import { looked, measured, plural, type Fact, type FactInput } from './types.ts';

/** Нет ли ключей в слайдах и документах. Чужие личные данные ищет исполнитель, поэтому «всё чисто» здесь не говорим. */
export const LEAK_CHECKS = ['Б60', 'Б70'] as const;
/** Открываются ли ссылки. */
export const LINK_CHECKS = ['П61', 'П70'] as const;

/** Слова автора: здесь ищем ссылки. В данных и файлах библиотек адреса чужие. */
const TEXT = /\.(md|mdx|txt|html?|rtf|tex)$/i;
/** Всё, что могло попасть рядом с исследованием: выгрузки, тетради, расчёты. */
const PLAIN = /\.(csv|tsv|json|ya?ml|toml|ini|cfg|xml|ipynb|sql|r|sh)$/i;
const MAX_LINKS = 300;
const AT_ONCE = 8;
/** Сколько всего ждём сайты: остальные ссылки останутся непроверенными, и об этом скажем. */
const LINKS_MS = 90_000;
type LinkState = 'ok' | 'gone' | 'nohost' | 'unsure';
/** Ответ сайта, но не дольше `ms`. */
const within = (job: Promise<LinkState>, ms: number): Promise<LinkState> => new Promise((ok, fail) => { const t = setTimeout(ok, Math.max(0, ms), 'unsure'); job.then(ok, fail).finally(() => clearTimeout(t)); });

async function papers(x: FactInput, want: (f: string) => boolean): Promise<{ file: string; lines: string[] }[]> {
  const out: { file: string; lines: string[] }[] = [];
  for (const file of x.files.filter(want)) out.push({ file, lines: ((await readText(join(x.dir, file))) ?? '').split('\n') });
  return out;
}

const at = (file: string, lines: readonly string[], i: number): string => { const p = placeAt(file, lines, i + 1); return p ? `${originalOf(file)}, ${p[0]!.toLowerCase()}${p.slice(1)}` : `${file}:${i + 1}`; };

/** Ключ, найденный программой, — «нет», что бы ни сказал исполнитель: до него ключ не доходит, и он ответил бы «чисто». Сам ключ не храним. */
export async function leaks(x: FactInput): Promise<Fact | null> {
  const hits: { kind: string; where: string }[] = [];
  for (const { file, lines } of await papers(x, (f) => TEXT.test(f) || PLAIN.test(f) || isCode(f))) {
    const ours = originalOf(file) !== file && lines[0]?.startsWith(OFFICE_HEAD) === true;
    lines.forEach((l, i) => {
      const kind = ours ? (l.startsWith(HIDDEN) && l.slice(HIDDEN.length) !== MAYBE ? l.slice(HIDDEN.length) : null) : secretIn(l);
      if (kind) hits.push({ kind, where: at(file, lines, i) });
    });
  }
  if (hits.length === 0) return null;
  return { verdict: 'no', why: `В тексте ${plural(hits.length, 'место, похожее', 'места, похожих', 'мест, похожих')} на настоящий ключ: ${hits.slice(0, 3).map((h) => `${h.kind} — ${h.where}`).join('; ')}`, evidence: [looked(...hits.slice(0, 8).map((h) => `${h.where}: ${h.kind}`))] };
}

const OPEN: Record<string, string> = { ')': '(', '}': '{' };
/** Знаки после адреса — от предложения и разметки, а парная скобка бывает и в самом адресе. */
function trimmed(u: string): string {
  for (;;) {
    const last = u.at(-1) ?? '';
    const open = OPEN[last];
    if (/[.,;:!?*_]/.test(last) || (open && u.split(open).length < u.split(last).length)) u = u.slice(0, -1); else return u;
  }
}
/** Адреса, на которые ведёт текст. В HTML это только ссылки: шрифты, стили и картинки читатель не открывает. */
export function urlsOf(line: string, file: string): string[] {
  if (/\.html?$/i.test(file)) return [...line.matchAll(/<a\s[^>]{0,500}?href\s*=\s*["'](https?:\/\/[^"'\s]+)/gi)].map((m) => m[1]!.replace(/&amp;/g, '&'));
  // В LaTeX знаки адреса закрывают косой чертой.
  const text = /\.tex$/i.test(file) ? line.replace(/\\([_%&#~])/g, '$1').replace(/\}/g, ' ') : line;
  return [...text.matchAll(/https?:\/\/[^\s"'`<>\\|\]«»“”„…]+/g)].map((m) => trimmed(m[0].split('](')[0]!));
}

export async function deadLinks(x: FactInput): Promise<Fact> {
  const all = new Map<string, string>();
  for (const { file, lines } of await papers(x, (f) => TEXT.test(f))) lines.forEach((l, i) => { for (const u of urlsOf(l, file)) if (!all.has(u)) all.set(u, at(file, lines, i)); });
  if (all.size === 0) return { verdict: 'na', why: 'Ссылок нет', evidence: [looked('адреса в тексте слайдов и документов')] };
  if (!x.net?.link) return { verdict: 'unknown', why: `Ссылок: ${all.size}. Проверка по сети выключена, поэтому программа их не открывала`, evidence: [], offline: true };
  const list = [...all].slice(0, MAX_LINKS);
  const state = new Map<string, LinkState>();
  const until = Date.now() + LINKS_MS;
  // Старый адрес на http пробуем как https. Нет страницы там — ещё не значит, что её нет и на http.
  const open = async (u: string): Promise<LinkState> => { const s = await x.net!.link!(u.replace(/^http:/i, 'https:')); return s === 'gone' && /^http:/i.test(u) ? 'unsure' : s; };
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < list.length && !x.signal?.aborted && Date.now() < until) { const [u] = list[next++]!; state.set(u, await within(open(u), until - Date.now())); } }));
  // Не ответил ни один сайт — похоже, нет интернета: тогда и «такого сайта нет» ничего не значит.
  const online = [...state.values()].some((v) => v === 'ok' || v === 'gone');
  const late = list.length - state.size;
  const of = (...want: string[]): [string, string][] => list.filter(([u]) => want.includes(state.get(u) ?? 'unsure'));
  const [ok, gone, unsure] = [of('ok'), of('gone', ...(online ? ['nohost'] : [])), of('unsure', ...(online ? [] : ['nohost']))];
  const show = (l: [string, string][]): string => l.slice(0, 5).map(([u, w]) => `${u.slice(0, 120)} (${w})`).join('; ');
  const evidence = [measured('открыли ссылки из текста', [`открылись: ${ok.length}`, ...gone.map(([u, w]) => `нет страницы: ${u} — ${w}`), ...unsure.map(([u, w]) => `не узнали: ${u} — ${w}`)].join('\n'))];
  if (!online) return { verdict: 'unknown', why: `Ни одну из ${plural(list.length, 'ссылки', 'ссылок', 'ссылок')} открыть не вышло: нет интернета, или сайты не пускают программу`, evidence, offline: true };
  const rest = unsure.length > 0 ? ` Не узнали: ${show(unsure)}${late > 0 ? `; до ${late} не дошли за полторы минуты` : ''}.` : '';
  if (gone.length > 0) return { verdict: gone.length > 3 ? 'no' : 'almost', why: `Страницы нет: ${gone.length} из ${list.length}. ${show(gone)}.${rest}`, evidence };
  // Сайт не пустил программу — о самой ссылке это ничего не говорит: ни «да», ни «почти».
  if (unsure.length > 0) return { verdict: 'unknown', why: `Открылись ${ok.length} из ${list.length}.${rest} Откройте их сами`, evidence };
  return { verdict: 'yes', why: `Ссылки открываются: ${ok.length}${all.size > list.length ? `. Остальные ${all.size - list.length} не проверяли` : ''}`, evidence };
}
