import { join, normalize } from 'node:path';
import { partOf } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import type { Code } from './code.ts';
import { bare, importsOf } from './syntax.ts';
import type { FactInput } from './types.ts';

const JS = /\.[cm]?[jt]sx?$/;
const ENDS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];

export interface Link { from: string; to: string; what: Set<string> }
export interface Graph { links: Link[]; /** Доля строк кода на языках, связи которых мы понимаем. */ known: number }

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

/** Свои пакеты: имя → папка. Импорт по имени пакета ведёт в неё. */
async function ownPackages(x: Pick<FactInput, 'dir' | 'files'>): Promise<(to: string) => string | null> {
  const packages = new Map<string, string>();
  for (const f of x.files.filter((n) => n.endsWith('/package.json'))) {
    let j: Record<string, unknown>;
    try { j = (JSON.parse((await readText(join(x.dir, f))) ?? '{}') ?? {}) as Record<string, unknown>; } catch { continue; }
    if (typeof j.name === 'string') packages.set(j.name, f.slice(0, -'/package.json'.length));
  }
  return (to) => {
    const name = to.split('/').slice(0, to.startsWith('@') ? 2 : 1).join('/');
    const dir = packages.get(name);
    return dir === undefined ? null : join(dir, to.slice(name.length));
  };
}

/** Кто из частей кого использует: в TypeScript и JavaScript — по импортам, в Swift — по типам, объявленным в другой части. */
export async function graph(x: Pick<FactInput, 'dir' | 'files'>, code: Code): Promise<Graph> {
  const files = [...code.files.keys()];
  const part = partsOf(files);
  const links = new Map<string, Link>();
  const add = (f: string, target: string, what: string): void => {
    const [from, to] = [part.get(f)!, part.get(target)!];
    if (from === to) return;
    const key = `${from}\0${to}`;
    const l = links.get(key) ?? { from, to, what: new Set<string>() };
    l.what.add(what);
    links.set(key, l);
  };

  const js = files.filter((f) => JS.test(f));
  const own = await ownPackages(x);
  const types = new Map<string, Set<string>>();
  const typesOf = (f: string): Set<string> => { const t = types.get(f) ?? typesIn(code.files.get(f)!.join('\n')); types.set(f, t); return t; };
  for (const f of js) {
    const text = code.files.get(f)!.join('\n');
    for (const { to: path, typeOnly, names } of importsOf(text)) {
      // Типы исчезают при сборке: во время работы части друг от друга не зависят.
      if (typeOnly) continue;
      // `./x?worker` — тот же файл, собранный иначе.
      const to = path.replace(/\?.*$/, '');
      const pack = to.startsWith('.') ? null : own(to);
      if (!to.startsWith('.') && pack === null) continue;
      const base = (pack ?? normalize(join(f, '..', to))).replace(/\/$/, '');
      const all = [base, ...ENDS.map((e) => base.replace(JS, '') + e), ...ENDS.map((e) => base + e)];
      const hit = all.find((p) => part.has(p));
      if (hit && (!names?.length || !names.every((n) => typesOf(hit).has(n)))) add(f, hit, to);
    }
  }

  const swift = files.filter((f) => f.endsWith('.swift')).map((f) => [f, bare(code.files.get(f)!.join('\n'), 'swift').code] as const);
  const owner = new Map<string, string>();
  const times = new Map<string, number>();
  for (const [f, t] of swift) for (const m of t.matchAll(/^([ \t]*)((?:@\w+(?:\([^)\n]*\))?[ \t]+|\w+[ \t]+)*?)(?:class|struct|enum|actor|protocol|typealias)[ \t]+([A-Z]\w{2,})/gm)) {
    times.set(m[3]!, (times.get(m[3]!) ?? 0) + 1);
    if (!m[1] && !/\bprivate\b|\bfileprivate\b/.test(m[2]!)) owner.set(m[3]!, f);
  }
  for (const [f, t] of swift) {
    const seen = new Set<string>();
    for (const m of t.matchAll(/(?<![\w.])[A-Z]\w{2,}/g)) {
      // Имя, объявленное дважды, может значить что угодно.
      if (seen.has(m[0]) || times.get(m[0]) !== 1 || !owner.has(m[0])) continue;
      seen.add(m[0]);
      add(f, owner.get(m[0])!, m[0]);
    }
  }
  const size = (list: readonly string[]): number => list.reduce((n, f) => n + code.files.get(f)!.length, 0);
  return { links: [...links.values()], known: code.lines ? (size(js) + size(swift.map(([f]) => f))) / code.lines : 0 };
}

/** Пары частей, которые используют друг друга: подсказка исполнителю. */
export function pairs(g: Graph): string[] {
  const by = new Map(g.links.map((l) => [`${l.from}\0${l.to}`, l]));
  return g.links.flatMap((l) => {
    const back = l.from < l.to ? by.get(`${l.to}\0${l.from}`) : undefined;
    return back ? [`${l.from} ⇄ ${l.to}: ${[...l.what].slice(0, 4).join(', ')} / ${[...back.what].slice(0, 4).join(', ')}`] : [];
  }).slice(0, 60);
}
