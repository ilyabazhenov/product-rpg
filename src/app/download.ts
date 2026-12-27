import { dirname, isAbsolute, join } from 'node:path';
import type { Hero, RepoSource, Source, SourceProblem } from '../contract/state.ts';
import { exists, removeDir } from '../platform/files.ts';
import { isRefusal } from '../platform/trouble.ts';
import { GithubError, partOf } from '../sources/github.ts';
import { message, startJob, type Ctx, type Running } from './context.ts';
import { repoDir } from './material.ts';
import { W } from './words/index.ts';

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
  r.view.note = W.download.loading(s.repo);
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
      note = W.download.old(message(e), s.fetchedAt.slice(0, 10));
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

/** Убрать недокачанное с прошлого запуска. Не убралось — работе это не помеха. */
export async function dropPart(s: Source): Promise<void> {
  if (s.kind === 'repo' && typeof s.into === 'string' && isAbsolute(s.into)) await removeDir(partOf(s.repo, s.into)).catch((e: unknown) => { console.error('Недокачанная папка не убралась:', e); });
}

/** «Скачать в папку»: папка становится источником вместо своей копии. */
export function downloadTo(c: Ctx, h: Hero, sourceId: string, parent: string): void {
  const s = h.sources.find((x): x is RepoSource => x.id === sourceId && x.kind === 'repo');
  if (!s) throw new Error(W.download.here);
  const to = join(parent, s.repo.split('/')[1]!);
  startJob(c, 'download', h.id, null, [], async (r) => {
    try {
      if (await exists(to)) throw new Error(W.download.taken(to));
      r.view.note = W.download.saving(s.repo, to);
      if (s.into !== to) await dropPart(s);
      // Записываем до начала: закроют программу — скажем, что не докачали.
      s.into = to;
      await c.save(h);
      await c.github.download(s.repo, to, { signal: r.stop.signal, onProgress: (n) => { r.view.done = n; c.changed(); } });
      h.sources = h.sources.map((x) => (x.id === s.id ? { id: s.id, kind: 'folder', path: to, remote: s.repo } : x));
      await removeDir(repoDir(c.dataDir, h.id, s.id));
      c.sourceViews.delete(s.id);
      await c.save(h);
    } catch (e) {
      // Программу закрыли: пометка остаётся до следующего запуска.
      if ((!r.stop.signal.aborted || r.view.stopping) && s.into !== undefined) { await dropPart(s); delete s.into; await c.save(h); }
      // Папка уже занята и подобное — не беда источника: он просто ещё не в папке.
      if (!r.stop.signal.aborted) c.sourceViews.set(s.id, { id: s.id, problem: e instanceof GithubError || isRefusal(e) ? problemOf(e) : 'notLoaded', note: message(e), lastCommitAt: null, git: true, behind: 0 });
    }
  });
}

/** Скачивание прервало закрытие программы: начать его снова в ту же папку или забыть. */
export async function leftDownload(c: Ctx, h: Hero, sourceId: string, again: boolean): Promise<void> {
  const s = h.sources.find((x): x is RepoSource => x.id === sourceId && x.kind === 'repo');
  const to = s?.into;
  if (!s || typeof to !== 'string' || !isAbsolute(to)) throw new Error(W.download.nothing);
  if (again) { downloadTo(c, h, sourceId, dirname(to)); return; }
  // Уборка — тоже работа героя: новое скачивание в это же место подождёт её конца.
  await startJob(c, 'download', h.id, null, [], async () => { await dropPart(s); delete s.into; await c.save(h); }).over;
}
