import { join } from 'node:path';
import type { Hero, RepoSource, SourceProblem } from '../contract/state.ts';
import { exists, removeDir } from '../platform/files.ts';
import { isRefusal } from '../platform/trouble.ts';
import { GithubError } from '../sources/github.ts';
import { message, startJob, type Ctx, type Running } from './context.ts';
import { repoDir } from './material.ts';

export function problemOf(e: unknown): SourceProblem {
  if (!(e instanceof GithubError)) return isRefusal(e) ? 'disk' : 'failed';
  return e.kind === 'stopped' ? 'notLoaded' : e.kind;
}

/** Имя репозитория могли сменить: GitHub сам ведёт на новое. */
async function rename(c: Ctx, s: RepoSource, signal: AbortSignal): Promise<void> {
  const info = await c.github.repo(s.repo, signal).catch(() => null);
  if (!info) return;
  s.repo = info.name;
  s.sizeKb = info.sizeKb;
  s.closed = info.closed;
}

async function fetchCopy(c: Ctx, h: Hero, s: RepoSource, r: Running): Promise<void> {
  r.view.note = `Загружаю ${s.repo}`;
  c.changed();
  await rename(c, s, r.stop.signal);
  await c.github.fetch(s.repo, repoDir(c.dataDir, h.id, s.id), { signal: r.stop.signal, onProgress: (n) => { r.view.done = n; c.changed(); } });
  s.fetchedAt = new Date().toISOString();
  c.sourceViews.delete(s.id);
}

/** Обновить свои копии перед работой. Нет связи — работаем с тем, что есть; возвращает, о чём сказать. */
export async function refreshCopies(c: Ctx, h: Hero, r: Running): Promise<string | null> {
  let note: string | null = null;
  for (const s of h.sources.filter((x): x is RepoSource => x.kind === 'repo')) {
    try { await fetchCopy(c, h, s, r); } catch (e) {
      if (!s.fetchedAt || r.stop.signal.aborted) throw e;
      note = `${message(e)}. Изучаю версию, скачанную ${s.fetchedAt.slice(0, 10).split('-').reverse().join('.')}`;
    }
  }
  r.view.done = null;
  return note;
}

/** Загрузить копии, которых ещё нет; `again` — и те, что прошлый раз не загрузились. */
export function loadCopies(c: Ctx, h: Hero, again = false): void {
  const todo = h.sources.filter((s): s is RepoSource => s.kind === 'repo' && (s.fetchedAt === null || (again && (c.sourceViews.get(s.id)?.problem ?? null) !== null)));
  if (todo.length === 0) return;
  startJob(c, 'download', h.id, null, [], async (r) => {
    for (const s of todo) {
      try { await fetchCopy(c, h, s, r); } catch (e) {
        c.sourceViews.set(s.id, { id: s.id, problem: problemOf(e), note: message(e), lastCommitAt: null, git: true, behind: 0 });
      }
    }
    await c.save(h);
  });
}

/** «Скачать в папку»: папка становится источником вместо своей копии. */
export function downloadTo(c: Ctx, h: Hero, sourceId: string, parent: string): void {
  const s = h.sources.find((x): x is RepoSource => x.id === sourceId && x.kind === 'repo');
  if (!s) throw new Error('Этот репозиторий уже в папке');
  const to = join(parent, s.repo.split('/')[1]!);
  startJob(c, 'download', h.id, null, [], async (r) => {
    try {
      if (await exists(to)) throw new Error(`Папка ${to} уже есть. Выберите другое место`);
      r.view.note = `Скачиваю ${s.repo} в ${to}`;
      c.changed();
      await c.github.download(s.repo, to, { signal: r.stop.signal, onProgress: (n) => { r.view.done = n; c.changed(); } });
      h.sources = h.sources.map((x) => (x.id === s.id ? { id: s.id, kind: 'folder', path: to, remote: s.repo } : x));
      await removeDir(repoDir(c.dataDir, h.id, s.id));
      c.sourceViews.delete(s.id);
      await c.save(h);
    } catch (e) {
      // Папка уже занята и подобное — не беда источника: он просто ещё не в папке.
      if (!r.stop.signal.aborted) c.sourceViews.set(s.id, { id: s.id, problem: e instanceof GithubError || isRefusal(e) ? problemOf(e) : 'notLoaded', note: message(e), lastCommitAt: null, git: true, behind: 0 });
    }
  });
}
