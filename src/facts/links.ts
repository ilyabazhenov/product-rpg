import { builtinModules } from 'node:module';
import { join, normalize } from 'node:path';
import type { Evidence } from '../core/types.ts';
import { partOf } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import type { Code } from './code.ts';
import { bare, importsOf } from './syntax.ts';
import { measured, plural, type Fact, type FactInput } from './types.ts';

const JS = /\.[cm]?[jt]sx?$/;
const ENDS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];

interface Place { file: string; line: number; quote: string }
/** Связь двух частей. `solid` — держится на импорте или хотя бы на двух разных типах; одно имя могло совпасть случайно. */
export interface Link { from: string; to: string; what: Set<string>; solid: boolean; place: Place }
export interface Graph { /** Папки. Файл прямо в общей папке частью не считается, но связь через него видна. */ parts: string[]; links: Link[]; /** Доля строк кода на языках, связи которых мы понимаем. */ known: number; /** Импорты, про которые неизвестно, куда они ведут. */ unclear: string[] }

/** Номер строки по месту в тексте. */
function liner(text: string): (i: number) => number {
  const ends: number[] = [];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) ends.push(i);
  return (i) => {
    let [a, b] = [0, ends.length];
    while (a < b) { const m = (a + b) >> 1; if (ends[m]! < i) a = m + 1; else b = m; }
    return a + 1;
  };
}

/** Имена, за которыми в этом файле стоят только типы: импорт такого имени при сборке исчезает. */
function typesIn(text: string): Set<string> {
  const { code } = bare(text, 'js');
  const types = new Set([...code.matchAll(/(?<![\w$.])(?:interface|type)\s{1,20}([\w$]+)\s{0,20}[<={e]/g)].map((m) => m[1]!));
  for (const i of importsOf(text)) if (i.typeOnly) for (const n of i.names ?? []) types.add(n);
  for (const m of code.matchAll(/(?<![\w$.])(?:const|let|var|function|class|enum|namespace)\s{1,20}([\w$]+)/g)) types.delete(m[1]!);
  return types;
}

/**
 * Части для графа. Файл прямо в общей папке — сам себе часть: он не папка, и круг через неё был бы выдуман.
 * Вся программа в одной папке — части лежат уровнем ниже.
 */
function partsOf(files: readonly string[]): Map<string, string> {
  let of = new Map(files.map((f) => [f, partOf(f)]));
  for (let depth = 0; depth < 6; depth += 1) {
    const all = new Set(of.values());
    const outer = new Set([...all].flatMap((p) => p.split('/').slice(0, -1).map((_, i, s) => s.slice(0, i + 1).join('/'))));
    const next = new Map([...of].map(([f, p]) => [f, outer.has(p) ? f : p]));
    const folders = new Set([...next].flatMap(([f, p]) => (p === f ? [] : [p])));
    if (folders.size !== 1) return next;
    const only = [...folders][0]!;
    const deeper = new Map([...next].map(([f, p]) => {
      const rest = p === only ? f.slice(only === '.' ? 0 : only.length + 1).split('/') : [];
      return [f, rest.length > 1 ? (only === '.' ? rest[0]! : `${only}/${rest[0]}`) : p];
    }));
    if (![...deeper].some(([f, p]) => p !== next.get(f))) return next;
    of = deeper;
  }
  return of;
}

const OUTSIDE = /^(node|bun|npm|jsr|https?|data):/;
/** Куда ведёт импорт не по относительному пути: в чужую библиотеку, в свой пакет или неизвестно куда. */
async function shortcuts(x: Pick<FactInput, 'dir' | 'files'>): Promise<{ foreign(to: string): boolean; own(to: string): string | null }> {
  const packages = new Map<string, string>();
  const libs = new Set<string>(['electron']);
  const node = new Set(builtinModules);
  const odd: string[] = [];
  for (const f of x.files) {
    if (/(^|\/)[tj]sconfig[^/]*\.json$/.test(f)) {
      const paths = /"paths"\s*:\s*\{([^}]*)\}/.exec((await readText(join(x.dir, f))) ?? '')?.[1] ?? '';
      for (const m of paths.matchAll(/"([^"]+)"\s*:/g)) odd.push(m[1]!.replace(/\*.*$/, ''));
    } else if (/(^|\/)package\.json$/.test(f)) {
      let j: Record<string, unknown>;
      try { j = (JSON.parse((await readText(join(x.dir, f))) ?? '{}') ?? {}) as Record<string, unknown>; } catch { continue; }
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const n of Object.keys((j[k] as object | undefined) ?? {})) libs.add(n.replace(/^@types\//, ''));
      if (typeof j.name === 'string' && f.includes('/')) packages.set(j.name, f.slice(0, -'/package.json'.length));
    }
  }
  const nameOf = (to: string): string => to.split('/').slice(0, to.startsWith('@') ? 2 : 1).join('/');
  return {
    own(to) { const dir = packages.get(nameOf(to)); return dir === undefined ? null : join(dir, to.slice(nameOf(to).length)); },
    foreign: (to) => OUTSIDE.test(to) || node.has(to) || (libs.has(nameOf(to)) && !odd.some((o) => o !== '' && to.startsWith(o))),
  };
}

/** Кто из частей кого использует: в TypeScript и JavaScript — по импортам, в Swift — по типам, объявленным в другой части. */
export async function graph(x: Pick<FactInput, 'dir' | 'files'>, code: Code): Promise<Graph> {
  const files = [...code.files.keys()];
  const part = partsOf(files);
  const links = new Map<string, Link>();
  const unclear = new Set<string>();
  const add = (f: string, target: string, what: string, line: number, solid: boolean): void => {
    const [from, to] = [part.get(f)!, part.get(target)!];
    if (from === to) return;
    const key = `${from}\0${to}`;
    const l = links.get(key) ?? { from, to, what: new Set<string>(), solid, place: { file: f, line, quote: code.files.get(f)![line - 1]!.trim().slice(0, 300) } };
    l.what.add(what);
    l.solid ||= solid || l.what.size > 1;
    links.set(key, l);
  };

  const js = files.filter((f) => JS.test(f));
  const mine = await shortcuts(x);
  const known = new Set(x.files);
  const types = new Map<string, Set<string>>();
  const typesOf = (f: string): Set<string> => { const t = types.get(f) ?? typesIn(code.files.get(f)!.join('\n')); types.set(f, t); return t; };
  for (const f of js) {
    const text = code.files.get(f)!.join('\n');
    const line = liner(text);
    for (const { to: path, index, typeOnly, names } of importsOf(text)) {
      // Типы исчезают при сборке: во время работы части друг от друга не зависят.
      if (typeOnly) continue;
      if (path === null) { unclear.add(`${f}:${line(index)}`); continue; }
      // `./x?worker` — тот же файл, собранный иначе.
      const to = path.replace(/\?.*$/, '');
      const pack = to.startsWith('.') ? null : mine.own(to);
      if (!to.startsWith('.') && pack === null) { if (!mine.foreign(to)) unclear.add(to); continue; }
      const base = (pack ?? normalize(join(f, '..', to))).replace(/\/$/, '');
      const all = [base, ...ENDS.map((e) => base.replace(JS, '') + e), ...ENDS.map((e) => base + e)];
      const hit = all.find((p) => part.has(p));
      if (hit) { if (!names?.length || !names.every((n) => typesOf(hit).has(n))) add(f, hit, to, line(index), true); continue; }
      // Файл есть, но не код: картинка, стиль, данные. Чего в снимке нет совсем, того мы не знаем.
      if (pack !== null || (!all.some((p) => known.has(p)) && !known.has(`${base.replace(JS, '')}.d.ts`) && (JS.test(base) || !/\.\w+$/.test(base)))) unclear.add(to);
    }
  }

  const swift = files.filter((f) => f.endsWith('.swift')).map((f) => {
    const b = bare(code.files.get(f)!.join('\n'), 'swift');
    if (b.broken) unclear.add(f);
    return [f, b.code] as const;
  });
  const owner = new Map<string, string>();
  const times = new Map<string, number>();
  for (const [f, t] of swift) for (const m of t.matchAll(/^([ \t]*)((?:@\w+(?:\([^)\n]*\))?[ \t]+|\w+[ \t]+)*?)(?:class|struct|enum|actor|protocol|typealias)[ \t]+([A-Z]\w{2,})/gm)) {
    times.set(m[3]!, (times.get(m[3]!) ?? 0) + 1);
    if (!m[1] && !/\bprivate\b|\bfileprivate\b/.test(m[2]!)) owner.set(m[3]!, f);
  }
  for (const [f, t] of swift) {
    const seen = new Set<string>();
    const line = liner(t);
    for (const m of t.matchAll(/(?<![\w.])[A-Z]\w{2,}/g)) {
      // Имя, объявленное дважды, может значить что угодно.
      if (seen.has(m[0]) || times.get(m[0]) !== 1 || !owner.has(m[0])) continue;
      seen.add(m[0]);
      add(f, owner.get(m[0])!, m[0], line(m.index), false);
    }
  }
  const size = (list: readonly string[]): number => list.reduce((n, f) => n + code.files.get(f)!.length, 0);
  return { parts: [...new Set([...part].flatMap(([f, p]) => (f === p ? [] : [p])))], links: [...links.values()], known: code.lines ? (size(js) + size(swift.map(([f]) => f))) / code.lines : 0, unclear: [...unclear] };
}

const outgoing = (links: readonly Link[]): Map<string, Link[]> => {
  const next = new Map<string, Link[]>();
  for (const l of links) { const was = next.get(l.from); if (was) was.push(l); else next.set(l.from, [l]); }
  return next;
};

/** Узлы, которые достижимы друг из друга: в каждой группе есть круг. */
function knots(links: readonly Link[]): string[][] {
  const next = outgoing(links);
  const back = outgoing(links.map((l) => ({ ...l, from: l.to, to: l.from })));
  const seen = new Set<string>();
  const order: string[] = [];
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [{ at: start, i: 0 }];
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const l = next.get(top.at)?.[top.i];
      top.i += 1;
      if (!l) { order.push(top.at); stack.pop(); } else if (!seen.has(l.to)) { seen.add(l.to); stack.push({ at: l.to, i: 0 }); }
    }
  }
  const taken = new Set<string>();
  const out: string[][] = [];
  for (const start of order.reverse()) {
    if (taken.has(start)) continue;
    taken.add(start);
    const group = [start];
    for (let i = 0; i < group.length; i += 1) for (const l of back.get(group[i]!) ?? []) if (!taken.has(l.to)) { taken.add(l.to); group.push(l.to); }
    if (group.length > 1) out.push(group);
  }
  return out;
}

/** Со скольких частей пробуем найти самый короткий круг. */
const TRIES = 60;
/** Короткий круг, которым можно показать беду; null — кругов нет. */
export function loop(links: readonly Link[]): Link[] | null {
  const group = knots(links).sort((a, b) => a.length - b.length)[0];
  if (!group) return null;
  const inside = new Set(group);
  const next = outgoing(links.filter((l) => inside.has(l.from) && inside.has(l.to)));
  let best: Link[] | null = null;
  for (const start of group.sort().slice(0, TRIES)) {
    const came = new Map<string, Link>();
    const queue = [start];
    for (let i = 0; i < queue.length && !came.has(start); i += 1) for (const l of next.get(queue[i]!) ?? []) if (!came.has(l.to)) { came.set(l.to, l); queue.push(l.to); }
    const way: Link[] = [];
    let at = start;
    do { const l = came.get(at)!; way.push(l); at = l.from; } while (at !== start);
    if (!best || way.length < best.length) best = way.reverse();
  }
  return best;
}

/** Пары частей, которые используют друг друга: подсказка исполнителю. */
export function pairs(g: Graph): string[] {
  const by = new Map(g.links.map((l) => [`${l.from}\0${l.to}`, l]));
  return g.links.flatMap((l) => {
    const back = l.from < l.to ? by.get(`${l.to}\0${l.from}`) : undefined;
    return back ? [`${l.from} ⇄ ${l.to}: ${[...l.what].slice(0, 4).join(', ')} / ${[...back.what].slice(0, 4).join(', ')}`] : [];
  }).slice(0, 60);
}

/** Сколько кода надо понимать, чтобы говорить «кругов нет». */
const ENOUGH = 0.9;

/** А3. null — судить по расчёту нельзя, ответит исполнитель. */
export function noLoops(g: Graph): Fact | null {
  const folders = new Set(g.parts);
  const bad = loop(g.links.filter((l) => l.solid && folders.has(l.from) && folders.has(l.to)));
  if (bad) {
    const quote = (l: Link): Evidence => ({ kind: 'quote', file: l.place.file, line: l.place.line, quote: l.place.quote, status: 'verified', note: `${l.from} → ${l.to}: ${[...l.what].slice(0, 3).join(', ')}` });
    return { verdict: 'no', why: `Части зависят друг от друга по кругу: ${[...bad.map((l) => l.from), bad[0]!.from].join(' → ')}`, evidence: bad.slice(0, 8).map(quote) };
  }
  // Круг через файл в общей папке — ещё не круг папок: судить читающему.
  if (g.known < ENOUGH || g.unclear.length > 0 || knots(g.links).some((k) => k.filter((p) => folders.has(p)).length > 1)) return null;
  const n = plural(Math.max(1, g.parts.length), 'часть', 'части', 'частей');
  return { verdict: 'yes', why: g.parts.length < 2 ? 'В программе одна часть: кругов быть не может' : `Проверили связи частей: ${n}, кругов нет`, evidence: [measured('связи между папками с кодом', `${n}, связей ${g.links.length}, кругов нет`)] };
}
