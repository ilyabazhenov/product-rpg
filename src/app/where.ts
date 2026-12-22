import { join } from 'node:path';
import type { FilePreview, Hero, Source } from '../contract/state.ts';
import { FACTS_DIR } from '../core/evidence.ts';
import { originalOf } from '../core/files.ts';
import { isPaper } from '../core/names.ts';
import { exists, inside, readText } from '../platform/files.ts';
import { isSecretFile, showFile } from '../sources/repo.ts';
import type { Ctx } from './context.ts';
import { paperLines, repoOf, subdirs } from './material.ts';

/** Источник и путь внутри него по пути из доказательства. */
export function locate(h: Hero, file: string): { source: Source; file: string } | null {
  for (const [id, sub] of subdirs(h.sources)) {
    const source = h.sources.find((s) => s.id === id)!;
    if (sub === '') return { source, file };
    if (file.startsWith(`${sub}/`)) return { source, file: file.slice(sub.length + 1) };
  }
  return h.sources[0] ? { source: h.sources[0], file } : null;
}

/** Текст файла из последнего коммита, а без git — с диска. Ничего не открывается и не запускается. */
export async function linesOf(c: Ctx, h: Hero, file: string): Promise<{ lines: string[]; path: string | null } | null> {
  const at = locate(h, file);
  if (!at || isSecretFile(at.file) || at.file.split('/').includes('..')) return null;
  const repo = await repoOf(c, h.id, at.source);
  const from = originalOf(at.file);
  if (from !== at.file && isPaper(h.type)) { const t = await paperLines(c, repo, from); if (t) return { lines: t, path: at.source.kind === 'folder' ? await inside(at.source.path, from) : null }; }
  const path = at.source.kind === 'folder' ? await inside(at.source.path, at.file) : null;
  const text = (repo.git ? await showFile(c.git, repo, at.file) : null) ?? (path ? await readText(path) : null);
  return text === null ? null : { lines: text.split('\n'), path };
}

export async function preview(c: Ctx, h: Hero, file: string, line: number): Promise<FilePreview> {
  if (file.split('/').includes(FACTS_DIR)) throw new Error('Это сведения, которые программа собрала на время оценки. Нужная строка — в ответе');
  const t = await linesOf(c, h, file);
  if (!t) throw new Error(`Файла ${file} в проекте уже нет`);
  const from = Math.max(1, line - 12);
  return { file, line, from, lines: t.lines.slice(from - 1, line + 20).map((l) => l.slice(0, 400)), path: t.path && (await exists(t.path)) ? t.path : null };
}

export const root = (s: Source): string => (s.kind === 'folder' ? s.path : `https://github.com/${s.repo}`);
export const fullPath = (h: Hero, file: string): string => { const at = locate(h, file); return at ? join(root(at.source), at.file) : file; };
