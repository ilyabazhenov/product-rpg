import { join } from 'node:path';
import { isOwnCode, isTest } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import { looked, measured, plural, type Fact, type FactInput } from './types.ts';

/** Экранов в этом источнике нет: судить о его виде не по чему. Рядом с источником, где экраны есть, не считается. */
export const NO_LOOK: Fact = { verdict: 'unknown', why: 'Своих экранов не нашли', evidence: [looked('стили, страницы и код экранов')] };

const SHEET = /\.(css|scss|sass|less)$/i;
const PAGE = /\.(html?|vue|svelte|astro|tsx|jsx)$|\.(css|styles?)\.[jt]s$/i;
/** Письма: стили в строке там обязательны. Остальное — не сам продукт. */
const SKIP = /(^|\/)(vendor|third_party|node_modules|generated|dist|build|out|docs?|examples?|bench|scripts?|tools|mock\w*|prototypes?|coverage|stories|storybook|e?mails?|email[-_]templates?)\/|^design\/|(^|\/)\.[^/]+\/|\.(min|stories|d)\.[a-z]+$|(^|\/)[\w.-]*e?mail[\w.-]*\.html?$/i;
/** Страница о продукте, а не он сам: её стили берём, только если других нет. */
const ABOUT = /(^|\/)(site|website|landing)\//i;

const NATIVE_FILE = /\.(xib|storyboard|xaml|axaml|qml|fxml)$|(^|\/)res\/layout[^/]*\/[^/]+\.xml$/i;
const NATIVE_CODE = /\bsome View\b|:\s*(?:NS|UI)(?:View|Window|ViewController|WindowController)\b|\bNSWindow\(|@Composable\b|\bextends State(?:less|ful)Widget\b|\b(?:import|from) (?:tkinter|PyQt\d|PySide\d)\b/;
const NATIVE_LANG = /\.(swift|mm?|kt|dart|py)$/i;

/** Больше в одном файле и во всех вместе не читаем. */
const FILE = 1_000_000;
const TOTAL = 20_000_000;
const LINE = 4000;
/** Меньше — судить не по чему. */
const FEW = 20;
const OFTEN = 8;
const DEPTH = 10;
const VALUE = 400;

const HEX = String.raw`#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])`;
const FUNC = String.raw`(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.][^()]{0,80}\)`;
const NAME = String.raw`(?<![\w-])(?:red|green|blue|yellow|orange|purple|pink|brown|gr[ae]y|silver|gold|navy|teal|maroon|olive|lime|aqua|cyan|magenta|crimson|tomato|coral|salmon|indigo|violet)(?![\w-])`;
const COLOR = new RegExp(`${HEX}|${FUNC}|${NAME}`, 'gi');
/** `222 47% 11%`: части цвета, которые собирает `hsl(var(--x))`. */
const PARTS = /^[\d.]+(?:deg)?[\s,]+[\d.]+%?[\s,]+[\d.]+%?$/;
const REF = /var\(\s*(--[\w-]+)\s*(?:,([^()]{0,100}))?\)|([$@][\w-]+)/g;
const COLORED = /^(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration(?:-color)?|column-rule(?:-color)?)$/;
const JS_COLORED = 'color|background(?:Color|Image)?|border(?:Top|Right|Bottom|Left)?(?:Color)?|outline(?:Color)?|boxShadow|textShadow|fill|stroke|caretColor|accentColor';

const TAILWIND: Readonly<Record<string, number>> = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30, '4xl': 36, '5xl': 48, '6xl': 60, '7xl': 72, '8xl': 96, '9xl': 128 };
const TW_SIZE = /(?<![\w-])text-(?:(xs|sm|base|lg|xl|[2-9]xl)|\[([\d.]{1,8}(?:px|rem|pt))\])(?![\w-])/g;
const TW_COLOR = /(?<![\w-])(?:bg|text|border|ring|fill|stroke|from|via|to|divide|outline|shadow|accent|caret|placeholder|decoration)-(?:([a-z]+-(?:50|[1-9]00|950)|(?:primary|secondary|muted|accent|destructive|foreground|background|card|popover|border|input|brand)(?:-foreground)?)(?![\w-])|\[(#[\da-f]{3,8}|(?:rgb|hsl)a?\([^\]\s]{1,60}\))\]|[[(](?:var\()?--[\w-]+)/gi;

/** Вырезать всё от начала до конца пары. Конца нет — оставляем как есть: просмотр за один проход. */
function without(text: string, open: string, close: string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const from = text.indexOf(open, at);
    const to = from < 0 ? -1 : text.indexOf(close, from + open.length);
    if (to < 0) return out + text.slice(at);
    out += `${text.slice(at, from)} `;
    at = to + close.length;
  }
}

/** Содержимое всех пар: `<style>…</style>`. */
function between(text: string, open: string, close: string): string[] {
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const from = text.indexOf(open, at);
    const start = from < 0 ? -1 : text.indexOf('>', from);
    const to = start < 0 ? -1 : text.indexOf(close, start);
    if (to < 0) return out;
    out.push(text.slice(start + 1, to));
    at = to + close.length;
  }
}

interface Rule { prop: string; value: string }
/** Объявления `свойство: значение`. Селекторы и вложенность не нужны. */
function rulesOf(css: string, lines = false): Rule[] {
  return css.split(lines ? /[;{}\n]/ : /[;{}]/).flatMap((c) => {
    const s = c.trim();
    const at = s.indexOf(':');
    const prop = at > 0 ? s.slice(0, at).trimEnd() : '';
    return /^(?:--|[$@])?[\w-]+$/.test(prop) ? [{ prop: prop.startsWith('--') || /^[$@]/.test(prop) ? prop : prop.toLowerCase(), value: s.slice(at + 1).trim().slice(0, VALUE) }] : [];
  });
}

interface Sheet { file: string; rules: Rule[]; /** Разметка и код рядом со стилями. */ text: string; sheet: boolean }

function parse(file: string, raw: string): Sheet {
  const cut = without(raw.split('\n').map((l) => l.slice(0, LINE)).join('\n'), '/*', '*/');
  if (SHEET.test(file)) {
    const css = /\.css$/i.test(file) ? cut : cut.replace(/(^|\s)\/\/.*/g, '$1');
    return { file, rules: rulesOf(css, /\.sass$/i.test(file)), text: css, sheet: true };
  }
  const text = without(without(cut, '<svg', '</svg>'), '<!--', '-->');
  const css = [
    ...between(text, '<style', '</style>'),
    ...[...text.matchAll(/\bstyle="([^"]{1,1000})"/g)].map((m) => m[1]!),
    ...[...text.matchAll(/(?:\bstyled[.(][^`\n]{0,120}|\bcss|\bcreateGlobalStyle|\binjectGlobal)`([^`]{1,20000})`/g)].map((m) => m[1]!),
  ];
  return { file, rules: css.flatMap((c) => rulesOf(c)), text, sheet: false };
}

/** Подставить переменные. Чужие стили могут ссылаться друг на друга по кругу или разрастаться: глубина и длина ограничены. */
function resolved(value: string, vars: ReadonlyMap<string, string>): string | null {
  let v = value;
  for (let i = 0; i < DEPTH; i += 1) {
    if (!/var\(|[$@]/.test(v)) return v.trim();
    let lost = false;
    v = v.replace(REF, (_, a: string | undefined, spare: string | undefined, b: string | undefined) => { const got = vars.get(a ?? b!) ?? spare; if (got === undefined) lost = true; return got ?? ''; });
    if (lost || v.length > VALUE) return null;
  }
  return null;
}

const LENGTH = /^([\d.]+)(px|rem|pt)$/;
function pixels(s: string): number | null {
  const m = LENGTH.exec(s);
  const n = m ? Number(m[1]) * (m[2] === 'rem' ? 16 : m[2] === 'pt' ? 4 / 3 : 1) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Размеры, которые задаёт файл, в пикселях. `em`, проценты и `clamp()` зависят от соседей: их не считаем. */
function sizesOf(s: Sheet, vars: ReadonlyMap<string, string>, tailwind: boolean): number[] {
  const out: (number | null)[] = [];
  for (const { prop, value } of s.rules) {
    if (prop !== 'font-size' && prop !== 'font') continue;
    const v = resolved(value.replace(/!important/i, ''), vars);
    if (v === null || (prop === 'font' && /\(/.test(v))) continue;
    out.push(prop === 'font-size' ? pixels(v) : pixels(v.split(/[\s/]+/).find((w) => LENGTH.test(w)) ?? ''));
  }
  if (!s.sheet) for (const m of s.text.matchAll(/\bfontSize:\s*(?:([\d.]{1,8})(?=[\s,}])|(['"])([\d.]{1,8}(?:px|rem|pt))\2)/g)) out.push(pixels(m[3] ?? `${m[1]}px`));
  if (tailwind) for (const m of s.text.matchAll(TW_SIZE)) out.push(m[1] ? TAILWIND[m[1]]! : pixels(m[2]!));
  return out.filter((n) => n !== null);
}

const same = (c: string): string => { const s = c.toLowerCase().replace(/\s+/g, ''); return /^#[\da-f]{3,4}$/.test(s) ? `#${[...s.slice(1)].map((x) => x + x).join('')}` : s; };

/** Цвета файла: вписанные числом и взятые из общего набора. */
function colorsOf(s: Sheet, vars: ReadonlyMap<string, string>, tailwind: boolean): { own: string[]; shared: number } {
  const own: string[] = [];
  let shared = 0;
  const add = (value: string): void => {
    const direct = value.replace(REF, ' ');
    own.push(...(direct.match(COLOR) ?? []).map(same));
    for (const [ref] of value.matchAll(REF)) {
      // Переменную, которой в стилях нет, задаёт код или библиотека: это тоже общий набор.
      const v = resolved(ref, vars);
      if (v === null || v.search(COLOR) >= 0 || PARTS.test(v)) shared += 1;
    }
  };
  for (const { prop, value } of s.rules) if (COLORED.test(prop)) add(value);
  if (!s.sheet) {
    for (const m of s.text.matchAll(new RegExp(String.raw`(?<![\w-])(?:${JS_COLORED}):\s*(['"])([^'"\n]{1,200})\1`, 'g'))) add(m[2]!);
    shared += [...s.text.matchAll(new RegExp(String.raw`(?<![\w-])(?:${JS_COLORED}):\s*(?:props\.)?(?:theme|colors?|tokens?|palette)[.[]`, 'g'))].length;
  }
  if (tailwind) for (const m of s.text.matchAll(TW_COLOR)) if (m[2]) own.push(same(m[2])); else shared += 1;
  return { own, shared };
}

export interface Look {
  sizes: Map<number, number>; sized: number; /** Доля восьми самых частых размеров. */ often: number;
  own: Set<string>; colored: number; /** Доля цветов мимо общего набора. */ aside: number;
  /** Файлы, где отступлений больше всего. */ odd: { file: string; n: number }[]; raw: { file: string; n: number }[];
}

const top = (m: ReadonlyMap<string, number>): { file: string; n: number }[] => [...m].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 8).map(([file, n]) => ({ file, n }));

/** Размеры и цвета всех стилей вместе. */
export function measure(files: readonly { file: string; text: string }[], tailwind: boolean): Look {
  const sheets = files.map((f) => parse(f.file, f.text));
  const vars = new Map<string, string>();
  // Тёмная тема меняет те же переменные: для размера и «это цвет» хватает первого значения.
  for (const s of sheets) for (const r of s.rules) if (/^(?:--|[$@])/.test(r.prop) && !vars.has(r.prop)) vars.set(r.prop, r.value.replace(/!default/i, '').trim());
  const sizes = new Map<number, number>();
  const own = new Set<string>();
  const [perFile, raw] = [new Map<string, number[]>(), new Map<string, number>()];
  let [literal, shared] = [0, 0];
  for (const s of sheets) {
    const list = sizesOf(s, vars, tailwind);
    perFile.set(s.file, list);
    for (const n of list) sizes.set(n, (sizes.get(n) ?? 0) + 1);
    const c = colorsOf(s, vars, tailwind);
    for (const x of c.own) own.add(x);
    raw.set(s.file, c.own.length);
    literal += c.own.length;
    shared += c.shared;
  }
  const often = new Set([...sizes].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, OFTEN).map(([n]) => n));
  const odd = new Map([...perFile].map(([f, l]) => [f, l.filter((n) => !often.has(n)).length]));
  const sized = [...sizes.values()].reduce((a, n) => a + n, 0);
  const colored = literal + shared;
  return {
    sizes, sized, often: sized === 0 ? 1 : 1 - [...odd.values()].reduce((a, n) => a + n, 0) / sized,
    own, colored, aside: colored === 0 ? 0 : literal / colored, odd: top(odd), raw: top(raw),
  };
}

type Mark = 'yes' | 'almost' | 'no';
const RANK: readonly Mark[] = ['yes', 'almost', 'no'];
export const markSizes = (l: Pick<Look, 'often'>): Mark => (l.often >= 0.95 ? 'yes' : l.often < 0.85 ? 'no' : 'almost');
/** Три цвета без переменных — тоже цельный вид: важно, сколько среди вписанных разных. */
export const markColors = (l: Pick<Look, 'aside' | 'own'>): Mark => (l.aside <= 0.1 || l.own.size <= 12 ? 'yes' : l.aside > 0.25 && l.own.size > 24 ? 'no' : 'almost');

/** Имя файла одной строкой: перенос в нём встал бы отдельной строкой доказательства. */
const flat = (f: string): string => f.replace(/[\p{C}\s]+/gu, ' ');

/** Держится ли оформление на одной системе. null — веб-стилей мало или экраны сделаны иначе: читает исполнитель. */
export async function oneLook(x: Pick<FactInput, 'dir' | 'files' | 'signal'>): Promise<Fact | null> {
  const mine = x.files.filter((f) => (SHEET.test(f) || PAGE.test(f)) && !isTest(f) && !SKIP.test(f));
  const product = mine.filter((f) => !ABOUT.test(f));
  const web = product.some((f) => SHEET.test(f));
  let native = 0;
  for (const f of x.files) {
    if (isTest(f) || !(NATIVE_FILE.test(f) || (NATIVE_LANG.test(f) && isOwnCode(f)))) continue;
    x.signal?.throwIfAborted();
    if (NATIVE_FILE.test(f) || NATIVE_CODE.test((await readText(join(x.dir, f), FILE)) ?? '')) native += 1;
    // Одно своё окошко рядом с веб-экранами — помощник, а не вид программы.
    if (native > (web ? 1 : 0)) return null;
  }
  const list = web ? product : mine;
  if (list.length === 0) return NO_LOOK;
  const files: { file: string; text: string }[] = [];
  const unread: string[] = [];
  let total = 0;
  for (const file of list) {
    x.signal?.throwIfAborted();
    const text = total > TOTAL ? null : await readText(join(x.dir, file), FILE);
    if (text === null) unread.push(flat(file)); else { files.push({ file, text }); total += text.length; }
  }
  const missed = unread.length > 0 ? `Не прочитали ${plural(unread.length, 'файл', 'файла', 'файлов')}: ${unread.slice(0, 3).join(', ')}` : '';
  if (unread.length * 10 > list.length) return { verdict: 'unknown', why: `Оформление посчитать не вышло. ${missed}`, evidence: [], gaps: unread.slice(0, 10).map((f) => `${f}: файл слишком большой или не читается`) };
  const packs = await Promise.all(x.files.filter((f) => /(^|\/)package\.json$/.test(f) && !SKIP.test(f)).map(async (f) => (await readText(join(x.dir, f))) ?? ''));
  const tailwind = packs.some((t) => t.includes('"tailwindcss"')) || files.some((f) => /@tailwind\b|@import\s+['"]tailwindcss|cdn\.tailwindcss\.com/.test(f.text));

  const l = measure(files, tailwind);
  const [bySize, byColor] = [l.sized >= FEW, l.colored >= FEW];
  if (!bySize && !byColor) return null;
  const marks = [...(bySize ? [markSizes(l)] : []), ...(byColor ? [markColors(l)] : [])];
  const verdict = marks.sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0]!;
  const [often, aside] = [Math.floor(l.often * 100), Math.ceil(l.aside * 100)];
  const said = [
    ...(bySize ? [l.sizes.size <= OFTEN ? `всего ${plural(l.sizes.size, 'размер', 'размера', 'размеров')} шрифта` : `размеров шрифта ${l.sizes.size}, восемь частых стоят в ${often}% мест`] : []),
    ...(byColor ? [l.own.size === 0 ? 'все цвета взяты из общего набора' : `мимо общего набора ${aside}% цветов, разных среди них ${l.own.size}`] : []),
  ].join('; ');
  const sizes = [...l.sizes].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const rows = [
    ...(bySize ? [`размеры: ${sizes.slice(0, 24).map(([n, k]) => `${n}px × ${k}`).join(', ')}${sizes.length > 24 ? ` и ещё ${sizes.length - 24}` : ''}`, ...l.odd.slice(0, 6).map((f) => `редких размеров ${f.n} — ${flat(f.file)}`)] : []),
    ...(byColor ? l.raw.slice(0, 6).map((f) => `цветов числом ${f.n} — ${flat(f.file)}`) : []),
  ];
  return {
    verdict, why: `${verdict === 'yes' ? 'Оформление держится на одном наборе' : verdict === 'almost' ? 'Общий набор есть, но от него часто отступают' : 'Общего набора нет или его обходят'}: ${said}${missed ? `. ${missed}` : ''}`,
    evidence: [measured('размеры шрифта и цвета в стилях', rows.join('\n') || 'отступлений нет')],
  };
}
