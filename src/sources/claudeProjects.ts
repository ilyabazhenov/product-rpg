import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export interface ClaudeProject { path: string; at: string }

export const claudeProjectsDir = (): string => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');

/** Папка чата из первых строк файла: остального не читаем. */
export async function cwdOf(file: string, limit = 60): Promise<string | null> {
  const input = createReadStream(file, { encoding: 'utf8', end: 2_000_000 });
  const rl = createInterface({ input });
  try {
    let n = 0;
    for await (const line of rl) {
      n += 1;
      const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(line);
      if (m) return JSON.parse(m[1]!) as string;
      if (n >= limit) return null;
    }
  } catch { /* файл исчез или испорчен */ } finally { rl.close(); input.destroy(); }
  return null;
}

/** Временные папки и рабочие копии — не продукты. */
export const isTemporary = (p: string): boolean =>
  ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', tmpdir()].some((t) => p === t || p.startsWith(`${t}/`))
  || /\/(\.claude\/worktrees|worktrees|scratch-workspaces|node_modules|\.Trash|Library\/Caches)(\/|$)/.test(p)
  || p === homedir() || p === '/';

/** Папки, где пользователь работал в Claude Code: только путь и дата последнего чата. */
export async function claudeProjects(root = claudeProjectsDir()): Promise<ClaudeProject[]> {
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  const found = new Map<string, number>();
  const one = async (dir: string): Promise<void> => {
    const files = (await readdir(join(root, dir)).catch(() => [])).filter((f) => f.endsWith('.jsonl'));
    const dated = (await Promise.all(files.map(async (f) => {
      const p = join(root, dir, f);
      return { p, at: await stat(p).then((s) => s.mtimeMs, () => 0) };
    }))).sort((a, b) => b.at - a.at);
    for (const { p, at } of dated.slice(0, 3)) {
      const cwd = await cwdOf(p);
      if (!cwd) continue;
      if (!isTemporary(cwd) && await stat(cwd).then((s) => s.isDirectory(), () => false)) found.set(cwd, Math.max(found.get(cwd) ?? 0, at));
      return;
    }
  };
  const list = dirs.filter((d) => d.isDirectory() && !/^-private-tmp|^-tmp|worktrees/.test(d.name)).map((d) => d.name);
  for (let i = 0; i < list.length; i += 16) await Promise.all(list.slice(i, i + 16).map(one));
  return [...found].map(([path, at]) => ({ path, at: new Date(at).toISOString() })).sort((a, b) => b.at.localeCompare(a.at));
}
