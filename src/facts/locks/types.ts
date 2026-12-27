import { posix } from 'node:path';
import { ru, W, type Words } from '../words/index.ts';

/** Имена экосистем в osv.dev. Других не отправляем: неизвестная роняет весь запрос. */
export type Ecosystem = 'npm' | 'PyPI' | 'Go' | 'crates.io' | 'RubyGems' | 'Packagist' | 'Maven' | 'NuGet' | 'Pub' | 'Hex' | 'SwiftURL';

export interface Pack {
  ecosystem: Ecosystem;
  name: string;
  version: string;
  /** Едет ли пользователю; null — по файлам не видно. */
  ships: boolean | null;
  from: string;
  /** Почему версия или место неточны: покажем рядом с находкой. */
  note?: string;
}

/** Чего мы не знаем: пока пробел есть, «да» не бывает. */
export interface Gap { from: string; /** Как назвать место человеку, если это не файл. */ name?: string; why: string; /** Чего именно не знаем, поштучно: по этому видно, стал ли пробел больше. На всех языках одно и то же, иначе смена языка сошла бы за новый пробел. */ items?: readonly string[] }
export const fromOf = (g: Gap): string => g.name ?? g.from;
/** Причина: человеку — на языке программы, для сравнения — всегда по-русски. */
export type Say = (w: Words) => string;
export const gap = (from: string, say: Say): Gap => ({ from, why: say(W), items: [say(ru)] });
/** Пробел по частям, для сравнения с прежним. */
export const partsOf = (g: Gap): string[] => (g.items ?? [g.why]).slice(0, 200).map((i) => `${tidy(g.from)}: ${i}`);

export interface Files {
  /** Файлы продукта, вместе с теми, что в снимок не попали. */
  list: readonly string[];
  /** То же вместе со служебными папками. */
  every?: readonly string[];
  /** null — прочитать нельзя. */
  text(f: string): Promise<string | null>;
}

export interface Found {
  packs: Pack[];
  gaps: Gap[];
  /** Файлы, где версии закреплены. */
  locks: string[];
  /** Файлы с зависимостями без закреплённых версий. */
  unlocked: string[];
  /** Закреплено ли всё, по файлу не видно. */
  unsure: string[];
}

export type Reader = (x: Files) => Promise<Found>;

export const nothing = (): Found => ({ packs: [], gaps: [], locks: [], unlocked: [], unsure: [] });
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const dirOf = (f: string): string => (f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '');
export const baseOf = (f: string): string => f.slice(f.lastIndexOf('/') + 1);
export const named = (x: Files, ...names: string[]): string[] => x.list.filter((f) => names.includes(baseOf(f)));

/** Имя и версия из чужого файла идут в запрос и в текст задания: пропускаем только похожее на имя и версию. */
export const isName = (s: string): boolean => /^[@\w][\w@./:~+-]{0,213}$/.test(s);
export const isVersion = (s: string): boolean => /^\d[\w.+~!-]{0,99}$/.test(s);
/** Чужая строка для показа: без переносов и управляющих знаков. */
export const tidy = (s: string, n = 160): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\u2800]+/g, ' ').trim().slice(0, n);
/** Несколько имён для причины. Непохожие на имена не показываем, только считаем. */
export function few(names: readonly string[], n = 3): string {
  const good = names.filter(isName).slice(0, n);
  const rest = names.length - good.length;
  return good.length === 0 ? W.locks.count(names.length) : `${good.join(', ')}${rest > 0 ? W.more(rest) : ''}`;
}

/**
 * Текст чужого файла перед разбором: без длинных пустот. На них выражения с `\s*` перебирают варианты часами.
 * null — это не текст: так выглядит, например, UTF-16.
 */
export function calm(text: string | null): string | null {
  if (text === null || text.includes('\0')) return null;
  let blank = 0;
  return text.replace(/^\uFEFF/, '').replace(/[^\S\n]{100,}/g, ' ').split('\n').filter((l) => { blank = l.trim() === '' ? blank + 1 : 0; return blank < 3; }).join('\n');
}

/** Путь, записанный в файле, от корня проекта. null — ведёт наружу. */
export function pathFrom(file: string, to: string): string | null {
  const p = posix.normalize(posix.join(dirOf(file), to.replace(/\\/g, '/')));
  return p.startsWith('..') || to.startsWith('/') ? null : p;
}

/** Файл рядом или выше: у рабочих областей блокировка одна на всех. */
export function above(x: Files, dir: string, names: readonly string[]): string | undefined {
  const have = new Set(x.list);
  for (let d = dir; ; d = dirOf(d.slice(0, -1))) {
    const f = names.map((n) => d + n).find((n) => have.has(n));
    if (f || d === '') return f;
  }
}

export const UNREAD: Say = (w) => w.locks.unread;
export const NO_LOCK: Say = (w) => w.locks.noLock;

/** Пакеты не из открытого реестра: имён не называем и наружу не отправляем. */
export function closedGap(from: string, count: number): Gap[] {
  return several(from, (w) => w.locks.closed, count, W.locks.closedTail);
}
/** Пробел, у которого известно только число. */
export function several(from: string, what: Say, count: number, tail = ''): Gap[] {
  return count > 0 ? [{ from, why: `${what(W)}: ${count}${tail}`, items: Array.from({ length: Math.min(count, 200) }, (_, i) => `${what(ru)} №${i + 1}`) }] : [];
}
/** Пробел с именами библиотек. */
export const listed = (from: string, what: Say, names: readonly string[]): Gap => ({ from, why: `${what(W)}: ${few(names)}`, items: names.map((n) => `${what(ru)}: ${isName(n) ? n : '?'}`) });

/** Всё, до чего можно дойти от начальных имён. Круги не страшны. */
export function reach(from: Iterable<string>, next: (n: string) => Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const left = [...from];
  while (left.length > 0) {
    const n = left.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    left.push(...next(n));
  }
  return seen;
}

/** Адрес ведёт на один из этих узлов. */
export function hostIn(url: string, hosts: readonly string[]): boolean {
  try { return hosts.includes(new URL(url).hostname.toLowerCase()); } catch { return false; }
}
