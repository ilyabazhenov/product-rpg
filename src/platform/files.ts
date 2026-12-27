import { randomUUID } from 'node:crypto';
import { constants, type Dirent } from 'node:fs';
import { appendFile, copyFile, cp, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { tryRun } from './process.ts';
import { words } from './words/index.ts';

export const exists = (p: string): Promise<boolean> => lstat(p).then(() => true, () => false);

export const isDirectory = (p: string): Promise<boolean> => stat(p).then((s) => s.isDirectory(), () => false);

/** Настоящий путь внутри папки (ссылки раскрыты); null — файла нет или он снаружи. */
export async function inside(root: string, file: string): Promise<string | null> {
  try {
    const [r, f] = await Promise.all([realpath(root), realpath(join(root, file))]);
    return f === r || f.startsWith(r + sep) ? f : null;
  } catch { return null; }
}

/** Путь без ссылок; null — такого нет. */
export const realPath = (p: string): Promise<string | null> => realpath(p).catch(() => null);

/** Запись целиком или никак: новый файл рядом, прежний остаётся копией `.bak`. `spoiled` — прежний испорчен: целую копию он не затирает, а сам остаётся под этим именем. */
export async function writeSafely(path: string, text: string, spoiled?: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  const h = await open(tmp, 'w', 0o600);
  // На полном диске запись повторяют снова и снова: недописанный файл не должен оставаться.
  try {
    try {
      await h.writeFile(text, 'utf8');
      await h.sync();
    } finally { await h.close(); }
    if (await exists(path)) await copyFile(path, spoiled ?? `${path}.bak`);
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => undefined);
    throw e;
  }
}

/** Дописать строки, которых в файле ещё нет: после сбоя те же строки приходят второй раз. Оборванную строку не продолжаем. */
export async function appendLines(path: string, lines: readonly string[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const was = await readFile(path, 'utf8').catch((e: unknown) => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw e; });
  const known = new Set(was.split('\n'));
  const fresh = lines.filter((l) => !known.has(l));
  if (fresh.length > 0) await appendFile(path, `${was === '' || was.endsWith('\n') ? '' : '\n'}${fresh.join('\n')}\n`, { mode: 0o600, flush: true });
}

export async function readText(path: string, max = 4_000_000): Promise<string | null> {
  try {
    const s = await lstat(path);
    if (!s.isFile() || s.size > max) return null;
    return await readFile(path, 'utf8');
  } catch { return null; }
}

export async function readJson(path: string): Promise<unknown> {
  const t = await readText(path, 60_000_000);
  if (t === null) return undefined;
  try { return JSON.parse(t) as unknown; } catch { return undefined; }
}

/** Файлы папки (пути от неё), без ссылок и без названных папок. */
export async function walk(root: string, skip: (name: string, dir: boolean) => boolean = () => false, limit = 60_000, links = false): Promise<string[]> {
  const out: string[] = [];
  const go = async (dir: string): Promise<void> => {
    let list: Dirent[];
    try { list = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (out.length >= limit) return;
      if (skip(e.name, e.isDirectory())) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) await go(p);
      else if (e.isFile() || (links && e.isSymbolicLink())) out.push(relative(root, p).split(sep).join('/'));
    }
  };
  await go(root);
  return out;
}

/** Копия бывает большой, а диск — медленным, но не настолько. */
const COPY_MS = 30 * 60_000;

/** Копия папки: на APFS мгновенная и без места на диске, иначе обычная. Копия ссылки — та же ссылка. */
export async function cloneDir(from: string, to: string, signal?: AbortSignal): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  if (process.platform === 'darwin') {
    const r = await tryRun('/bin/cp', ['-cRp', from, to], { timeoutMs: COPY_MS, ...(signal ? { signal } : {}) });
    if (r.stopped) throw new Error(r.stopped === 'timeout' ? words().files.slow : words().files.stopped);
    if (r.code === 0) return;
    // Часть файлов могла не скопироваться (сокеты, права) — проверяем, что папка есть.
    if (await exists(to)) return;
  }
  const late = Date.now() + COPY_MS;
  const go = (): boolean => {
    if (signal?.aborted) throw new Error(words().files.stopped);
    if (Date.now() > late) throw new Error(words().files.slow);
    return true;
  };
  await cp(from, to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE, filter: go });
}

export const removeDir = (p: string): Promise<void> => rm(p, { recursive: true, force: true, maxRetries: 3 });
