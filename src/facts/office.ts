import { inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import { OFFICE_HEAD } from '../core/files.ts';
import { hideInWords, MAYBE, secretIn } from './secrets.ts';

/**
 * Текст из `.pptx` и `.docx`. Файл чужой, поэтому всё с пределами: сколько частей, сколько после распаковки и сколько времени.
 * На диск из архива не пишем, вложенные архивы не открываем, объявления XML (в них живут сущности) не принимаем.
 */
const MAX_PARTS = 10_000;
const MAX_PART = 20_000_000;
const MAX_ALL = 80_000_000;
const MAX_TEXT = 1_300_000;
/** Рамок с текстом на слайде и мест в макете: больше бывает только в нарочно собранном файле. */
const MAX_SHAPES = 3000;
const MAX_SLIDES = 2000;
/** Поиск паролей на строке без пробелов растёт квадратом её длины. */
const MAX_LINE = 10_000;
const MAX_MS = 15_000;

export class OfficeError extends Error {}
const no = (why: string): never => { throw new OfficeError(why); };
const unpack = promisify(inflateRaw) as (b: Buffer, o: { maxOutputLength: number }) => Promise<Buffer>;

interface Part { method: number; size: number; at: number }
interface Pack { read(name: string): Promise<string | null>; names: string[] }

/** Оглавление ZIP. Размерам из него не верим: предел держит распаковка. */
function open(b: Buffer): Pack {
  const tail = b.subarray(Math.max(0, b.length - 65_557));
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0 || end + 22 > tail.length) no('Это не файл Office, или он испорчен');
  const count = tail.readUInt16LE(end + 10);
  let at = tail.readUInt32LE(end + 16);
  if (count > MAX_PARTS || at === 0xffffffff) no('В файле слишком много частей');
  const parts = new Map<string, Part>();
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) no('Файл испорчен');
    const [flags, method, size] = [b.readUInt16LE(at + 8), b.readUInt16LE(at + 10), b.readUInt32LE(at + 20)];
    const [name, extra, note] = [b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32)];
    if (flags & 1) no('Файл закрыт паролем');
    // Имя служит только ключом: пути из архива никуда не ведут.
    parts.set(b.toString('utf8', at + 46, at + 46 + name), { method, size, at: b.readUInt32LE(at + 42) });
    at += 46 + name + extra + note;
  }
  const until = Date.now() + MAX_MS;
  let all = 0;
  return {
    names: [...parts.keys()],
    async read(name) {
      const p = parts.get(name);
      if (!p) return null;
      if (Date.now() > until) no('Файл читается слишком долго');
      if (p.at + 30 > b.length || b.readUInt32LE(p.at) !== 0x04034b50) no('Файл испорчен');
      const from = p.at + 30 + b.readUInt16LE(p.at + 26) + b.readUInt16LE(p.at + 28);
      const raw = b.subarray(from, from + p.size);
      const room = Math.min(MAX_PART, MAX_ALL - all);
      let out: Buffer = raw;
      if (p.method === 8) out = await unpack(raw, { maxOutputLength: Math.max(1, room) }).catch(() => no('Часть файла не распаковалась или после распаковки слишком велика'));
      else if (p.method !== 0) no('Файл сжат незнакомым способом');
      if (out.length > room) no('После распаковки файл слишком велик');
      all += out.length;
      return out.toString('utf8');
    },
  };
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plain = (s: string): string => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(lt|gt|amp|quot|apos));/gi, (m, d?: string, x?: string, n?: string) => {
  if (n) return NAMED[n.toLowerCase()] ?? m;
  const c = d ? Number(d) : parseInt(x!, 16);
  return c > 0 && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : '';
});

interface Seen { open?: (tag: string, get: (name: string) => string | undefined) => void; close?: (tag: string) => void; text?: (t: string) => void }
/** Проход по XML за один раз, без дерева. Имена тегов без приставки: `a:t` → `t`. */
function walk(xml: string, on: Seen): void {
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt !== i) on.text?.(plain(xml.slice(i, lt < 0 ? undefined : lt)));
    if (lt < 0) return;
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt); if (e < 0) return; i = e + 3; continue; }
    if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt); if (e < 0) return; on.text?.(xml.slice(lt + 9, e)); i = e + 3; continue; }
    if (xml.startsWith('<!', lt)) no('В файле есть объявления XML: такое не читаем');
    const gt = xml.indexOf('>', lt);
    if (gt < 0) return;
    i = gt + 1;
    if (xml[lt + 1] === '?') continue;
    const body = xml.slice(lt + 1, gt);
    const name = (/^\/?([\w.:-]{1,80})/.exec(body)?.[1] ?? '').split(':').at(-1)!;
    if (body[0] === '/') { on.close?.(name); continue; }
    on.open?.(name, (n) => { const at = body.indexOf(` ${n}="`); if (at < 0) return undefined; const from = at + n.length + 3; const to = body.indexOf('"', from); return to < 0 ? undefined : plain(body.slice(from, to)); });
    if (body.endsWith('/')) on.close?.(name);
  }
}

type Links = Map<string, { to: string; kind: string; out: boolean }>;
/** Связи части: номер → куда ведёт. */
async function links(p: Pack, part: string): Promise<Links> {
  const at = part.lastIndexOf('/');
  const out: Links = new Map();
  walk((await p.read(`${part.slice(0, at)}/_rels/${part.slice(at + 1)}.rels`)) ?? '', { open: (t, get) => {
    if (t !== 'Relationship') return;
    const to = get('Target') ?? '';
    const away = get('TargetMode') === 'External';
    const path: string[] = to.startsWith('/') ? [] : part.slice(0, at).split('/');
    for (const s of to.split('/')) if (s === '..') path.pop(); else if (s && s !== '.') path.push(s);
    out.set(get('Id') ?? '', { to: away ? to : path.join('/'), kind: (get('Type') ?? '').split('/').at(-1)!, out: away });
  } });
  return out;
}

/** Строка автора: переводы строк внутри неё сделали бы вторую строку, без знака «>». */
const line = (t: string): string => t.replace(/[\s\u0085\u2028\u2029]+/g, ' ').trim();
const word = (t: string): string => t.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 40).trim();
export const HIDDEN = 'Программа скрыла здесь: ';

const PIECES = new RegExp(`.{1,${MAX_LINE}}(?:\\s|$)|.{1,${MAX_LINE}}`, 'gsu');

/** Собирает текст. Своё пишем как есть, слова автора — только после «>»: подделать пометку программы нельзя. */
class Sheet {
  private readonly out: string[] = [];
  private size = 0;
  own(t: string): void { this.size += t.length + 1; if (this.size > MAX_TEXT) no('Текста слишком много'); this.out.push(t); }
  author(title: string, list: readonly string[]): void {
    const rows = list.map(line).filter(Boolean).flatMap((t) => (t.length > MAX_LINE ? t.match(PIECES)! : [t]));
    if (rows.length === 0) return;
    const text = rows.join('\n');
    const kinds = new Set(rows.map(secretIn).filter((k) => k !== null));
    const safe = hideInWords(text);
    // Скрыли больше, чем узнали по виду: пароль с именем, `password=…`, или заглушка. Молчать нельзя: исполнитель этого уже не увидит.
    if (safe !== text && kinds.size === 0) kinds.add(MAYBE);
    this.own(title);
    if (kinds.size > 0) this.own(`${HIDDEN}${[...kinds].join(', ')}`);
    for (const l of safe.split('\n')) this.own(`> ${l}`);
  }
  gap(): void { this.own(''); }
  text(): string { return `${this.out.join('\n')}\n`; }
}

const pt = (sz: string | undefined): number | null => { const n = Number(sz); return Number.isFinite(n) && n > 0 ? Math.round(n / 10) / 10 : null; };
const HEAD = (name: string): string => `${OFFICE_HEAD}${line(name)}. Достала программа: слова автора стоят после знака «>», остальное добавила она.`;

/** Размер шрифта по уровням абзаца: 0 — первый. */
type Sizes = Map<number, number>;
interface Shape {
  /** Место из шаблона: заголовок, текст, колонтитул. null — своя надпись. */
  ph: { type: string; idx: string | undefined } | null;
  rows: string[];
  /** Размеры, названные прямо у текста, и уровни абзацев, у которых размер берётся из шаблона. */
  sizes: Set<number>; levels: Set<number>;
  list: Sizes; shrink: number | null;
  /** Таблица или график: размеры текста из макета на них не действуют. */
  frame: boolean;
}
interface Slide { list: Shape[]; hidden: boolean; fonts: Set<string>; colors: Set<string>; pictures: number; nameless: number; charts: string[] }
const crowd = (l: Shape[]): Shape[] => (l.length > MAX_SHAPES ? no('На слайде слишком много рамок') : l);
const TITLES = ['title', 'ctrTitle'];
const level = (tag: string): number | null => { const m = /^lvl([1-9])pPr$/.exec(tag); return m ? Number(m[1]) - 1 : null; };

/** Тексты слайда, шаблона или заметок по рамкам; таблицы — строками. */
function shapes(xml: string): Slide {
  const all: Slide = { list: [], hidden: false, fonts: new Set(), colors: new Set(), pictures: 0, nameless: 0, charts: [] };
  let s: Shape | null = null;
  let [row, cell, para]: [string[] | null, string[] | null, string | null] = [null, null, null];
  let [inText, inPic, inList, lvl, at, spare] = [false, false, false, 0, 0, 0];
  let sized: number | null = null;
  const start = (): Shape => { const x: Shape = { ph: null, rows: [], sizes: new Set(), levels: new Set(), list: new Map(), shrink: null, frame: false }; all.list.push(x); return x; };
  walk(xml, {
    open(t, get) {
      if (t === 'Fallback') { spare += 1; return; }
      if (spare > 0) return;
      if (t === 'sld' && get('show') === '0') all.hidden = true;
      else if (t === 'sp' || t === 'graphicFrame') { s = start(); s.frame = t === 'graphicFrame'; }
      else if (t === 'ph') { if (s) s.ph = { type: get('type') ?? 'body', idx: get('idx') }; }
      else if (t === 'pic') { all.pictures += 1; inPic = true; }
      else if (t === 'cNvPr' && inPic) { if (!get('descr')) all.nameless += 1; }
      else if (t === 'tr') row = [];
      else if (t === 'tc') cell = [];
      else if (t === 'lstStyle') inList = true;
      else if (level(t) !== null) at = level(t)!;
      else if (t === 'defRPr' && inList) { const n = pt(get('sz')); if (n && s) s.list.set(at, n); }
      else if (t === 'p') { para = ''; lvl = 0; }
      else if (t === 'pPr') lvl = Number(get('lvl') ?? 0) || 0;
      else if (t === 'r' || t === 'fld') sized = null;
      else if (t === 'rPr') sized = pt(get('sz'));
      else if (t === 'br' && para !== null) para += ' ';
      else if (t === 't') inText = true;
      else if (t === 'normAutofit') { const n = Number(get('fontScale')); if (s && n > 0) s.shrink = Math.round(n / 1000); }
      else if (t === 'latin') { const f = word(get('typeface') ?? ''); if (f && !f.startsWith('mj') && !f.startsWith('mn')) all.fonts.add(f); }
      else if (t === 'srgbClr') { const c = get('val') ?? ''; if (/^[0-9a-f]{6}$/i.test(c)) all.colors.add(c.toUpperCase()); }
      else if (t === 'chart') { const id = get('r:id'); if (id) all.charts.push(id); }
    },
    text(t) {
      if (!inText || spare > 0 || para === null) return;
      para += t;
      if (t.trim() && s) { if (sized) s.sizes.add(sized); else s.levels.add(lvl); }
    },
    close(t) {
      if (t === 'Fallback') { spare = Math.max(0, spare - 1); return; }
      if (spare > 0) return;
      if (t === 't') inText = false;
      else if (t === 'pic') inPic = false;
      // Дальше может идти картинка в месте шаблона: её место к этой рамке не относится.
      else if (t === 'sp' || t === 'graphicFrame') s = null;
      else if (t === 'lstStyle') inList = false;
      else if (t === 'p' && para !== null) { if (para.trim()) (cell ?? (s ??= start()).rows).push(para); para = null; }
      else if (t === 'tc') { row?.push((cell ?? []).join(' ')); cell = null; }
      else if (t === 'tr') { if (row?.some((c) => c.trim())) (s ??= start()).rows.push(row.join(' | ')); row = null; }
    },
  });
  return all;
}

/** Подписи и числа графика: они лежат в отдельной части. */
function chart(xml: string): string[] {
  const rows: string[] = [];
  const parts = ['title', 'cat', 'val', 'lvl'];
  let on = false;
  let now: string[] = [];
  // В новых графиках (водопад, воронка) числа лежат прямо в `pt`, в прежних — в `v` внутри него.
  walk(xml, {
    open(t) { if (t === 'v' || t === 't' || t === 'pt') on = true; else if (t === 'ser' || parts.includes(t)) now = []; },
    text(t) { if (on && t.trim() && now.length < 200) now.push(t.trim()); },
    close(t) { if (t === 'v' || t === 't' || t === 'pt') on = false; else if ((t === 'tx' || parts.includes(t)) && now.length) { rows.push(now.join('; ')); now = []; } },
  });
  return rows.slice(0, 60);
}

/** Шаблон слайда: его рамки, рамки образца и размеры по уровням. Одинаковы у многих слайдов, поэтому помним. */
interface Layout { own: Shape[]; master: Shape[]; styles: Record<string, Sizes> }
const kindOf = (t: string): string => (TITLES.includes(t) ? 'title' : ['subTitle', 'obj'].includes(t) ? 'body' : t);
function stylesOf(xml: string, tags: readonly string[]): Record<string, Sizes> {
  const out: Record<string, Sizes> = {};
  let [now, at] = ['', 0];
  walk(xml, {
    open(t, get) { if (tags.includes(t)) { now = t; out[t] = new Map(); } else if (level(t) !== null) at = level(t)!; else if (t === 'defRPr' && now) { const n = pt(get('sz')); if (n) out[now]!.set(at, n); } },
    close(t) { if (t === now) now = ''; },
  });
  return out;
}
/** Размер, который увидит зритель. null — в файле его не нашли. */
function sizeOf(x: Shape, lvl: number, l: Layout, plain: Sizes): number | null {
  const own = x.list.get(lvl);
  if (own) return own;
  if (!x.ph || x.frame) return plain.get(lvl) ?? 18;
  const { type, idx } = x.ph;
  const same = (s: Shape): boolean => s.ph !== null && kindOf(s.ph.type) === kindOf(type);
  const near = (idx === undefined ? undefined : l.own.find((s) => s.ph?.idx === idx)) ?? l.own.find(same);
  return near?.list.get(lvl) ?? l.master.find(same)?.list.get(lvl) ?? l.styles[kindOf(type) === 'title' ? 'titleStyle' : 'bodyStyle']?.get(lvl) ?? null;
}
const webOf = (at: Links): string[] => [...new Set([...at.values()].filter((x) => x.out && x.kind === 'hyperlink').map((x) => x.to))];
const NOT_WORDS = ['sldNum', 'dt'];

async function slides(name: string, p: Pack): Promise<string> {
  const main = 'ppt/presentation.xml';
  const rel = await links(p, main);
  const order: string[] = [];
  const top = (await p.read(main)) ?? no('В файле нет слайдов');
  walk(top, { open: (t, get) => { if (t === 'sldId') { const x = rel.get(get('r:id') ?? ''); if (x && !x.out) order.push(x.to); } } });
  const plain = stylesOf(top, ['defaultTextStyle']).defaultTextStyle ?? new Map<number, number>();
  const out = new Sheet();
  out.own(HEAD(name));
  if (order.length > MAX_SLIDES) no('Слайдов слишком много');
  out.own(`Слайдов: ${order.length}.`);
  const layouts = new Map<string, Promise<Layout>>();
  const layoutFrom = async (part: string): Promise<Layout> => {
    const up = [...(await links(p, part)).values()].find((x) => x.kind === 'slideMaster' && !x.out);
    const master = (up && (await p.read(up.to))) || '';
    const used = (x: string): Shape[] => crowd(shapes(x).list.filter((s) => s.ph !== null || s.rows.length > 0));
    return { own: used((await p.read(part)) ?? ''), master: used(master), styles: stylesOf(master, ['titleStyle', 'bodyStyle']) };
  };
  const layoutOf = (at: Links): Promise<Layout> => {
    const part = [...at.values()].find((x) => x.kind === 'slideLayout' && !x.out)?.to ?? '';
    if (!layouts.has(part)) layouts.set(part, part ? layoutFrom(part) : Promise.resolve({ own: [], master: [], styles: {} }));
    return layouts.get(part)!;
  };
  for (const [i, part] of order.entries()) {
    const xml = await p.read(part);
    out.gap();
    if (xml === null) { out.own(`## Слайд ${i + 1}`); out.own('Прочитать не вышло.'); continue; }
    const s = shapes(xml);
    const at = await links(p, part);
    const layout = await layoutOf(at);
    const title = (x: Shape): boolean => x.ph !== null && TITLES.includes(x.ph.type);
    out.own(`## Слайд ${i + 1}${s.hidden ? ' (скрытый)' : ''}`);
    for (const x of crowd(s.list.filter((y) => y.rows.length > 0)).filter((y) => !NOT_WORDS.includes(y.ph?.type ?? '')).sort((a, b) => Number(title(b)) - Number(title(a)))) {
      const from = [...x.levels].map((l) => sizeOf(x, l, layout, plain));
      const size = [...new Set([...x.sizes, ...from.filter((n) => n !== null)])].sort((a, b) => a - b);
      const what = title(x) ? 'Заголовок' : ['ftr', 'hdr'].includes(x.ph?.type ?? '') ? 'Колонтитул' : 'Текст';
      out.author(`${what}, ${[...(size.length ? [`${size.join(' и ')} пт`] : []), ...(from.includes(null) ? ['размер не определён'] : [])].join(', ')}${x.shrink ? `, ужат до ${x.shrink}%` : ''}:`, x.rows);
    }
    for (const r of s.charts) { const x = at.get(r); if (!x || x.out) continue; const rows = chart((await p.read(x.to)) ?? ''); if (rows.length > 0) out.author('График, подписи и числа:', rows); else out.own('График есть, но прочитать его не вышло.'); }
    for (const x of at.values()) if (x.kind === 'diagramData' && !x.out) out.author('Схема:', texts((await p.read(x.to)) ?? ''));
    out.author('Ссылки:', webOf(at));
    const notes = [...at.values()].find((x) => x.kind === 'notesSlide' && !x.out);
    if (notes) {
      out.author('Заметки докладчика:', shapes((await p.read(notes.to)) ?? '').list.filter((x) => !NOT_WORDS.includes(x.ph?.type ?? '')).flatMap((x) => x.rows));
      out.author('Ссылки в заметках:', webOf(await links(p, notes.to)));
    }
    for (const c of [...at.values()].filter((x) => x.kind === 'comments' && !x.out)) out.author('Комментарии:', texts((await p.read(c.to)) ?? ''));
    if (s.pictures > 0) out.own(`Картинок: ${s.pictures}, из них без описания: ${s.nameless}. Что на них, программа не видит.`);
    if (s.fonts.size > 0) out.own(`Свои шрифты: ${[...s.fonts].slice(0, 8).join(', ')}.`);
    if (s.colors.size > 0) out.own(`Свои цвета: ${[...s.colors].slice(0, 12).join(', ')}.`);
  }
  // Надписи шаблона видны на слайдах, хотя в самих слайдах их нет.
  const fixed = (await Promise.all(layouts.values())).flatMap((l) => [...l.own, ...l.master]).filter((x) => x.ph === null).flatMap((x) => x.rows);
  if (fixed.length > 0) { out.gap(); out.own('## Шаблон слайдов'); out.author('Надписи, которые видны на слайдах:', [...new Set(fixed)]); }
  await props(p, out);
  return out.text();
}

/** Абзацы простой части слайдов: схемы и комментарии. */
function texts(xml: string): string[] {
  const rows: string[] = [];
  let [now, on, spare] = ['', false, 0];
  walk(xml, {
    open(t) { if (t === 'Fallback') spare += 1; else if (t === 't' || t === 'text') on = true; else if (t === 'tab' || t === 'br') now += ' '; },
    text(t) { if (on && spare === 0) now += t; },
    close(t) { if (t === 'Fallback') spare = Math.max(0, spare - 1); if (t === 't' || t === 'text') on = false; if ((t === 'p' || t === 'text' || t === 'cm') && now.trim()) { rows.push(now); now = ''; } },
  });
  return rows;
}

/** Чего программа в файле не открывает: молчать об этом нельзя, иначе «ничего нет» окажется неправдой. */
function sealed(p: Pack, out: Sheet): void {
  const n = p.names.filter((x) => /^(ppt|word)\/(embeddings|activeX)\/[^/]+$/.test(x)).length;
  if (n > 0) { out.gap(); out.own(`Вложенных файлов: ${n}. Программа их не читает.`); }
}

/** Имя автора и название из свойств: их видит каждый, кому отдали файл. */
async function props(p: Pack, out: Sheet): Promise<void> {
  sealed(p, out);
  const got: string[] = [];
  let now = '';
  let on = false;
  walk((await p.read('docProps/core.xml')) ?? '', { open(t) { on = ['creator', 'lastModifiedBy', 'title', 'description', 'keywords'].includes(t); now = ''; }, text(t) { if (on) now += t; }, close() { if (on && now.trim()) got.push(now); on = false; } });
  if (got.length === 0) return;
  out.gap();
  out.own('## Свойства файла');
  out.author('Имена и описание, которые едут вместе с файлом:', [...new Set(got)]);
}

const HYPER = /HYPERLINK\s+"([^"]{1,2000})"/;
interface Told { /** Обычный абзац или строка таблицы. */ say(t: string): void; head?(t: string, level: number): void; /** Начало сноски. */ note?(id: string): void; gone?(t: string): void }
/** Проход по части Word. Адрес ссылки и номер сноски пишем там, где они стоят: иначе утверждение осталось бы без источника. */
function read(xml: string, at: Links, heads: ReadonlyMap<string, number>, on: Told): { pictures: number } {
  // Абзац с рамкой держит внутри другие абзацы, ячейка — другую таблицу, поэтому всё стопками.
  const paras: { text: string; level: number | null }[] = [];
  const rows: string[][] = [];
  const cells: string[][] = [];
  const urls: (string | null)[] = [];
  let [words, code, dead, spare, moved, pictures] = [false, false, '', 0, 0, 0];
  let field = '';
  const add = (t: string): void => { const para = paras.at(-1); if (dead) dead += t; else if (para && moved === 0) para.text += t; };
  const say = (t: string): void => { const c = cells.at(-1); if (c) c.push(t); else on.say(t); };
  const link = (u: string | null | undefined): void => { if (u) add(` (ссылка: ${u})`); };
  const endField = (): void => { link(HYPER.exec(field)?.[1]); field = ''; };
  walk(xml, {
    open(t, get) {
      // Запасной вид той же рамки для старых программ: иначе её текст был бы дважды.
      if (t === 'Fallback') { spare += 1; return; }
      if (spare > 0) return;
      if (t === 'p') paras.push({ text: '', level: null });
      else if (t === 'pStyle') { const para = paras.at(-1); if (para) para.level = heads.get(get('w:val') ?? '') ?? null; }
      else if (t === 't') words = true;
      else if (t === 'instrText') code = true;
      else if (t === 'fldChar') { const k = get('w:fldCharType'); if (k === 'begin') field = ''; else if (k === 'end') endField(); }
      else if (t === 'delText') { words = true; dead ||= ' '; }
      // Перенесённый правкой текст стоит в файле дважды: прежнее место пропускаем.
      else if (t === 'moveFrom') moved += 1;
      else if (t === 'tab' || t === 'br' || t === 'cr') add(' ');
      else if (t === 'noBreakHyphen') add('-');
      else if (t === 'footnoteReference') add(` [сноска ${get('w:id') ?? '?'}]`);
      else if (t === 'endnoteReference') add(` [концевая сноска ${get('w:id') ?? '?'}]`);
      else if (t === 'footnote' || t === 'endnote') on.note?.(`${t === 'endnote' ? 'концевая ' : ''}сноска ${get('w:id') ?? '?'}`);
      else if (t === 'tr') rows.push([]);
      else if (t === 'tc') cells.push([]);
      else if (t === 'drawing') pictures += 1;
      else if (t === 'hyperlink') { const x = at.get(get('r:id') ?? ''); urls.push(x?.out ? x.to : null); }
    },
    text(t) {
      if (spare > 0) return;
      // Word режет адрес поля на куски.
      if (code) { if (field.length < 4000) field += t; } else if (words) add(t);
    },
    close(t) {
      if (t === 'Fallback') { spare = Math.max(0, spare - 1); return; }
      if (spare > 0) return;
      if (t === 't') words = false;
      else if (t === 'instrText') code = false;
      else if (t === 'moveFrom') moved = Math.max(0, moved - 1);
      else if (t === 'hyperlink') link(urls.pop());
      else if (t === 'delText') { words = false; if (dead.trim()) on.gone?.(dead); dead = ''; }
      else if (t === 'p') {
        if (HYPER.test(field)) endField();
        const para = paras.pop();
        if (!para?.text.trim()) return;
        if (para.level === null || cells.length > 0 || !on.head) say(para.text); else on.head(para.text, para.level);
      } else if (t === 'tc') { const c = cells.pop(); if (c) rows.at(-1)?.push(c.join(' ')); }
      else if (t === 'tr') { const x = rows.pop(); if (x?.some((c) => c.trim())) say(x.join(' | ')); }
    },
  });
  return { pictures };
}

async function document(name: string, p: Pack): Promise<string> {
  const main = 'word/document.xml';
  const xml = (await p.read(main)) ?? no('В файле нет текста');
  const heads = new Map<string, number>();
  let style = '';
  walk((await p.read('word/styles.xml')) ?? '', { open(t, get) {
    if (t === 'style') style = get('w:styleId') ?? '';
    else if (t === 'name') { const m = /^(?:heading (\d)|title)$/i.exec(get('w:val') ?? ''); if (m) heads.set(style, Number(m[1] ?? 0)); }
    else if (t === 'outlineLvl') { const n = Number(get('w:val')); if (n >= 0 && n < 9 && !heads.has(style)) heads.set(style, n + 1); }
  } });
  const out = new Sheet();
  out.own(HEAD(name));
  out.own('Адреса «(ссылка: …)» и номера сносок программа поставила там, где они стоят в файле.');
  const gone: string[] = [];
  let body: string[] = [];
  let part = 0;
  const flush = (): void => { out.author('Текст:', body); body = []; };
  out.gap(); out.own('## Начало');
  const { pictures } = read(xml, await links(p, main), heads, {
    say: (t) => { body.push(t); }, gone: (t) => { gone.push(t); },
    head: (t, level) => { flush(); part += 1; out.gap(); out.own(`## Раздел ${part}`); out.author(level === 0 ? 'Название:' : `Заголовок ${level} уровня:`, [t]); },
  });
  flush();
  const parts = (re: RegExp): string[] => p.names.filter((x) => re.test(x)).sort();
  const words = async (re: RegExp): Promise<string[]> => {
    const list: string[] = [];
    let mark = '';
    for (const n of parts(re)) read((await p.read(n)) ?? '', await links(p, n), heads, { note: (id) => { mark = `[${id}] `; }, say: (t) => { list.push(mark + t); mark = ''; } });
    return list;
  };
  const other = async (re: RegExp, take: (x: string) => string[]): Promise<string[]> => { const list: string[] = []; for (const n of parts(re)) list.push(...take((await p.read(n)) ?? '')); return list; };
  const more: [string, string[]][] = [
    ['Сноски', await words(/^word\/(foot|end)notes\.xml$/)],
    ['Колонтитулы', [...new Set(await words(/^word\/(header|footer)\d*\.xml$/))]],
    ['Комментарии', await words(/^word\/comments\.xml$/)],
    ['Схемы', await other(/^word\/diagrams\/data\d*\.xml$/, texts)],
    ['Графики', await other(/^word\/charts\/chart(Ex)?\d*\.xml$/, chart)],
    ['Удалённое правкой, но ещё лежащее в файле', gone],
  ];
  for (const [title, list] of more) if (list.length > 0) { out.gap(); out.own(`## ${title}`); out.author('Текст:', list); }
  if (pictures > 0) { out.gap(); out.own(`Картинок, схем и графиков: ${pictures}. Что на картинках, программа не видит.`); }
  await props(p, out);
  return out.text();
}

/** Текст файла для снимка. Ошибка всегда словами: её увидят и человек, и исполнитель. */
export async function officeText(name: string, b: Buffer): Promise<string> {
  try {
    const p = open(b);
    return await (/\.pptx$/i.test(name) ? slides(name, p) : document(name, p));
  } catch (e) {
    if (e instanceof OfficeError) throw e;
    throw new OfficeError('Файл испорчен');
  }
}
