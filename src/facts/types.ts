import type { Evidence, Verdict } from '../core/types.ts';
import type { Git } from '../platform/git.ts';

/** Ответ расчёта. null — для этого языка или случая расчёта нет, проверку получит исполнитель. */
export interface Fact {
  verdict: Verdict;
  why: string;
  evidence: Evidence[];
  /** Что проверить не вышло: файл и причина. У «неизвестно» — только если больше ничего не мешает. */
  gaps?: string[];
  /** Не ответила сеть: стоит спросить ещё раз. */
  offline?: true;
}

export interface Net {
  json(url: string, body?: unknown): Promise<unknown>;
  /** Чтение GitHub; null — доступа нет. */
  github(path: string): Promise<unknown>;
  /** Открывается ли адрес из документа. Нет — программа ссылок не открывает. */
  link?(url: string): Promise<'ok' | 'gone' | 'nohost' | 'unsure'>;
}

export interface FactInput {
  git: Git;
  /** Где история; null — проект без git. */
  repo: { dir: string; ref: string } | null;
  /** Снимок, который видит и исполнитель. */
  dir: string;
  files: readonly string[];
  /** Чего в снимке нет: секреты, картинки, большие файлы. */
  left: readonly string[];
  /** null — проверка по сети выключена или нет связи. */
  net: Net | null;
  /** Папки, рядом с которыми искать готовые сборки: берём первую, где сборка есть. */
  builds?: readonly string[];
  now: number;
  signal?: AbortSignal;
}

export const found = (file: string, quote: string, line?: number): Evidence =>
  ({ kind: 'quote', file, quote: quote.trim().slice(0, 300), ...(line ? { line } : {}), status: 'verified' });
export const measured = (command: string, output: string): Evidence => ({ kind: 'measure', command, output: output.slice(0, 1500), status: 'verified' });
export const committed = (commit: string, note?: string): Evidence => ({ kind: 'commit', commit, status: 'verified', ...(note ? { note } : {}) });
export const looked = (...where: string[]): Evidence => ({ kind: 'searched', where, status: 'verified' });

const NAMES: [number, number, string][] = [[1, 1, 'one'], [2, 4, 'few']];
/** 1 файл, 2 файла, 5 файлов. */
export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  const kind = h > 10 && h < 20 ? 'many' : NAMES.find(([a, b]) => d >= a && d <= b)?.[2] ?? 'many';
  return `${n} ${kind === 'one' ? one : kind === 'few' ? few : many}`;
}
