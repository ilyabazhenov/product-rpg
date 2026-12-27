import type { Hero, Quest, SourceView, Work } from '../contract/state.ts';
import { ofProgram } from '../core/change.ts';
import { inWork } from '../core/quest.ts';
import { exists, realPath } from '../platform/files.ts';
import { commitPrint, contains, contentPrint, dirtyHashes, hasCommit, headOf, isGit, landed, sameIn, type Repo, workPrint, worktrees } from '../sources/repo.ts';
import { bound, folders, message, type Ctx } from './context.ts';
import { problemOf } from './download.ts';
import { repoOf } from './material.ts';
import { W } from './words/index.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const name = (p: string): string => p.split('/').filter(Boolean).at(-1) ?? p;

/** Спрашивать ли GitHub: `no` — сеть выключена, `later` — не сейчас, и что узнали раньше, остаётся. */
export type Web = 'yes' | 'no' | 'later';

const remoteAsked = new Map<string, { at: number; behind: number }>();
const REMOTE_MS = 5 * 60_000;

/** На GitHub есть коммит, которого нет в папке. */
async function behind(c: Ctx, repo: string, dir: string, signal?: AbortSignal): Promise<number> {
  const was = remoteAsked.get(repo);
  if (was && Date.now() - was.at < REMOTE_MS) return was.behind;
  remoteAsked.set(repo, { at: Date.now(), behind: was?.behind ?? 0 });
  try {
    const info = await c.github.repo(repo);
    const list = await c.github.read(`repos/${info.name}/branches?per_page=100`);
    const top = (Array.isArray(list) ? list : []).filter(isObj).find((b) => b.name === info.branch);
    const sha = isObj(top?.commit) ? String(top.commit.sha) : null;
    const n = sha && !(await hasCommit(c.git, dir, sha)) ? 1 : 0;
    signal?.throwIfAborted();
    remoteAsked.set(repo, { at: Date.now(), behind: n });
    return n;
  } catch { return was?.behind ?? 0; }
}

const openAsked = new Map<string, { at: number; open: boolean }>();
/** И после сбоя: подсказка не срочная, а без входа в GitHub запросов всего 60 в час. */
const OPEN_MS = 60 * 60_000;
/** Открыт ли репозиторий и есть ли в нём выпуск. Не узнали — молчим: о цели продукта спрашиваем только наверняка. */
async function isOpen(c: Ctx, repo: string, signal?: AbortSignal): Promise<boolean> {
  const was = openAsked.get(repo);
  if (was && Date.now() - was.at < OPEN_MS) return was.open;
  openAsked.set(repo, { at: Date.now(), open: was?.open ?? false });
  try {
    const info = await c.github.repo(repo, signal);
    const list = info.closed ? [] : await c.github.read(`repos/${info.name}/releases?per_page=10`, false, signal);
    const open = (Array.isArray(list) ? list : []).filter(isObj).some((r) => r.draft === false);
    signal?.throwIfAborted();
    openAsked.set(repo, { at: Date.now(), open });
    return open;
  } catch {
    // Остановили обход — это не ответ: спросим в следующий.
    if (signal?.aborted) { if (was) openAsked.set(repo, was); else openAsked.delete(repo); }
    return was?.open ?? false;
  }
}
/** Спрашиваем, только пока ответ что-то меняет: ступень ниже «для всех», и владелец её не подтвердил. */
const openOf = async (c: Ctx, h: Hero, repo: string | null, web: Web, signal?: AbortSignal): Promise<{ open?: true }> => {
  if (repo === null || web === 'no' || h.stage === 'all' || h.keptStage === h.stage) return {};
  return (web === 'later' ? openAsked.get(repo)?.open : await isOpen(c, repo, signal)) ? { open: true } : {};
};

const outAsked = new Map<string, number>();
/** До первого выпуска смотрим, не вышел ли он: тогда ждавшие его проверки снова становятся заданиями, и новая оценка для этого не нужна. */
async function sawRelease(c: Ctx, h: Hero, signal: AbortSignal): Promise<boolean> {
  if (!h.unreleased || h.release?.seen !== false) return false;
  const own = h.sources.flatMap((s) => (s.kind === 'repo' ? [s.repo] : s.remote ? [s.remote] : []));
  for (const repo of new Set([...own, ...h.release.repos])) {
    if (Date.now() - (outAsked.get(repo) ?? 0) < OPEN_MS) continue;
    outAsked.set(repo, Date.now());
    const list = await c.github.read(`repos/${repo}/releases?per_page=10`, false, signal).catch(() => null);
    if (signal.aborted) { outAsked.delete(repo); return false; }
    if (!(Array.isArray(list) ? list : []).filter(isObj).some((r) => r.draft === false)) continue;
    outAsked.delete(repo);
    if (h.release?.seen === false) h.release = { ...h.release, seen: true };
    return true;
  }
  return false;
}

async function sourceView(c: Ctx, h: Hero, id: string, web: Web, signal?: AbortSignal): Promise<SourceView> {
  const s = h.sources.find((x) => x.id === id)!;
  const base: SourceView = { id, problem: null, note: null, lastCommitAt: null, git: true, behind: 0 };
  if (s.kind === 'repo') {
    const was = c.sourceViews.get(id);
    const repo = await repoOf(c, h.id, s);
    const head = (await exists(repo.dir)) ? await headOf(c.git, repo) : null;
    if (!head) return was?.problem ? was : { ...base, problem: 'notLoaded', note: W.watch.before };
    return { ...base, lastCommitAt: head.at, problem: was?.problem ?? null, note: was?.note ?? null, ...await openOf(c, h, s.repo, web, signal) };
  }
  if (!(await exists(s.path))) return { ...base, problem: 'moved', note: W.watch.was(s.path) };
  if (!(await isGit(c.git, s.path))) return { ...base, git: false };
  const head = await headOf(c.git, { dir: s.path, git: true, ref: 'HEAD' });
  if (!head) return { ...base, problem: 'empty', note: W.watch.empty };
  return { ...base, lastCommitAt: head.at, behind: !s.remote || web === 'no' ? 0 : web === 'later' ? c.sourceViews.get(id)?.behind ?? 0 : await behind(c, s.remote, s.path, signal), ...await openOf(c, h, s.remote, web, signal) };
}

export type Place = Quest['base'][string];
/** Что лежит там, где сделана работа. Сравнить не с чем — null. */
export const printOf = async (c: Ctx, w: Work | null): Promise<string | null> => (!w || w.kind === 'branch' ? null : contentPrint(c.git, w.path));
const place = async (c: Ctx, dir: string): Promise<Place> => ({ head: (await headOf(c.git, { dir, git: true, ref: 'HEAD' }))?.hash ?? null, print: await workPrint(c.git, dir) });

/** Где что лежало, когда задание открыли: по отличиям видно, где его сделали. */
export async function remember(c: Ctx, h: Hero): Promise<Record<string, Place>> {
  const out: Record<string, Place> = {};
  for (const s of folders(h)) {
    if (!(await exists(s.path))) continue;
    const all = async (dir: string): Promise<Place> => ({ ...(await place(c, dir)), full: await contentPrint(c.git, dir), files: await dirtyHashes(c.git, dir) });
    out[s.path] = await all(s.path);
    for (const w of await worktrees(c.git, s.path)) if (!out[w.path] && await exists(w.path)) out[w.path] = await all(w.path);
  }
  return out;
}

/** Менялся ли код с начала задания. Папку без git сравнить не с чем: верим тому, что задание сделали. */
export async function worked(c: Ctx, q: Quest, w: Work | null): Promise<boolean> {
  if (!w) return false;
  if (w.kind === 'branch' || !(await isGit(c.git, w.path))) return true;
  const [was, now] = [q.base[w.path], await place(c, w.path)];
  return !was || now.head !== was.head || now.print !== was.print;
}

/** То же по содержимому. null — сравнить не с чем. Место появилось после начала задания — сравниваем с тем, что тогда лежало в остальных. */
export async function changed(c: Ctx, q: Quest, w: Work): Promise<boolean | null> {
  const now = await printOf(c, w);
  const was = q.base[w.path];
  if (now === null) return null;
  if (was) return was.full ? now !== was.full : worked(c, q, w);
  if (Object.values(q.base).some((b) => b.full === now)) return false;
  // Новую копию заводят и от чужого коммита. Незакоммиченного нет, а коммит старше задания — в ней ещё не работали. Время коммита — в целых секундах.
  const [here, head] = await Promise.all([place(c, w.path), headOf(c.git, { dir: w.path, git: true, ref: 'HEAD' })]);
  const fresh = here.print === '' && (Object.values(q.base).some((b) => b.head === here.head) || (head !== null && q.openedAt !== null && Date.parse(head.at) < Math.floor(Date.parse(q.begunAt ?? q.openedAt) / 1000) * 1000));
  return !fresh;
}

const HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/**
 * Менялся ли код с тех пор, как дан хоть один ответ этого задания: исправить могли и до того, как его взяли. null — узнать нельзя.
 * Верно до первой законченной проверки: дальше ответы даны уже по сданной работе, и нетронутая папка отличалась бы от них всегда.
 */
export async function sinceAnswer(c: Ctx, h: Hero, q: Quest, w: Work): Promise<boolean | null> {
  if (q.left !== undefined) return false;
  const now = await printOf(c, w);
  if (now === null) return null;
  const seen = await Promise.all(q.plan.checks.map(async (id): Promise<boolean | null> => {
    const a = ofProgram(h.answers[id]);
    // Ответ дан по незакоммиченному в другом месте: здесь о нём судить нельзя.
    if (a?.print) return a.work && a.work.path !== w.path ? false : a.print !== now;
    // Значение из файла героя уходит в команду git.
    const at = a?.base?.[w.sourceId];
    const was = typeof at === 'string' && HASH.test(at) ? await commitPrint(c.git, w.path, at) : null;
    // В рабочей копии без кода ответа — старый код, а не исправленный. Коммита не знаем — верим только папке продукта.
    if (was === null) return w.kind === 'folder' ? null : false;
    return was !== now && await contains(c.git, { dir: w.path, git: true, ref: 'HEAD' }, at!);
  }));
  return seen.includes(true) ? true : seen.includes(null) ? null : false;
}

/** Места, где могли сделать работу: папки героя и их рабочие копии. Герой бывает подпапкой общего репозитория: в копии он там же. */
export async function placesOf(c: Ctx, h: Hero): Promise<Work[]> {
  const out: Work[] = [];
  for (const s of folders(h)) {
    if (!(await exists(s.path))) continue;
    out.push({ label: name(s.path), path: s.path, sourceId: s.id, kind: 'folder', committed: false });
    const own = await realPath(s.path);
    for (const { path, copy } of await sameIn(c.git, s.path)) {
      if (await realPath(path) !== own && await exists(path)) out.push({ label: W.watch.copy(copy.branch ?? name(copy.path)), path, sourceId: s.id, kind: 'worktree', committed: false });
    }
  }
  return out;
}

/** Задание, изменения которого ищем: каким оно было, когда обход начался. */
interface Hunted { id: string; openedAt: string; since: string; base: Quest['base']; works: Work[] }

/** Копии проекта и ветки, где после начала каждого задания что-то изменилось. Обходим их один раз на героя, сколько бы заданий ни было. */
async function findWorks(c: Ctx, h: Hero, web: Web): Promise<Hunted[]> {
  // При проверке смотрим ещё раз: с тех пор как экран открыли, работу могли дополнить.
  const all = h.tasks.flatMap((q): Hunted[] => (q.openedAt && inWork(q) ? [{ id: q.id, openedAt: q.openedAt, since: q.begunAt ?? q.openedAt, base: q.base, works: [] }] : []));
  if (all.length === 0) return [];
  for (const s of folders(h)) {
    if (!(await exists(s.path))) continue;
    if (!(await isGit(c.git, s.path))) { for (const t of all) t.works.push({ label: name(s.path), path: s.path, sourceId: s.id, kind: 'folder', committed: true }); continue; }
    const others = (await worktrees(c.git, s.path)).filter((w) => w.path !== s.path);
    for (const w of [{ path: s.path, branch: null as string | null }, ...others]) {
      if (!(await exists(w.path))) continue;
      const now = await place(c, w.path);
      const at = (await headOf(c.git, { dir: w.path, git: true, ref: 'HEAD' }))?.at;
      const work: Work = { label: w.path === s.path ? name(s.path) : W.watch.copy(w.branch ?? name(w.path)), path: w.path, sourceId: s.id, kind: w.path === s.path ? 'folder' : 'worktree', committed: (now.print ?? '') === '' };
      for (const t of all) {
        const was = t.base[w.path];
        if (was ? now.head !== was.head || now.print !== was.print : (at !== undefined && Date.parse(at) > Date.parse(t.since)) || (now.print ?? '') !== '') t.works.push({ ...work });
      }
    }
  }
  for (const s of h.sources) {
    const repo = s.kind === 'repo' ? s.repo : s.remote;
    if (!repo || web === 'no') continue;
    const list = web === 'later' ? null : await c.github.read(`repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=10`).catch(() => null);
    // Не спросили или не ответили — найденное раньше не пропадает: иначе проверка молча взяла бы другую работу.
    if (list === null) { for (const t of all) t.works.push(...(c.works.get(t.id) ?? []).filter((w) => w.kind === 'branch' && w.sourceId === s.id)); continue; }
    for (const p of (Array.isArray(list) ? list : []).filter(isObj)) {
      const ref = isObj(p.head) && isObj(p.head.repo) && p.head.repo.full_name === repo ? String(p.head.ref) : null;
      if (!ref) continue;
      for (const t of all) if (Date.parse(String(p.updated_at)) > Date.parse(t.since)) t.works.push({ label: W.watch.pull(String(p.number), ref), path: `${repo}#${ref}`, sourceId: s.id, kind: 'branch', committed: true });
    }
  }
  return all;
}

/** Работу закоммитили или влили: пометка «не закоммичено» снимается. */
export async function settleWork(c: Ctx, h: Hero): Promise<boolean> {
  let changed = false;
  for (const a of Object.values(h.answers)) {
    if (!a.uncommitted || !a.work) continue;
    const s = h.sources.find((x) => x.id === a.work!.source);
    if (!s || (s.kind === 'folder' && !(await exists(s.path)))) continue;
    const repo: Repo = await repoOf(c, h.id, s);
    const head = await headOf(c.git, repo);
    if (!head) continue;
    const w = a.work;
    const done = (!w.dirty && w.head !== null && await contains(c.git, repo, w.head)) || await landed(c.git, repo, w);
    if (done) { delete a.uncommitted; delete a.work; changed = true; }
  }
  return changed;
}

/** Обновить всё, что видно по папкам одного героя. Прервали — остаётся прежнее. */
export async function look(c: Ctx, h: Hero, signal: AbortSignal, web: Web = c.settings.net ? 'yes' : 'no'): Promise<void> {
  const b = bound(c, signal);
  for (const s of h.sources) {
    try {
      const v = await sourceView(b, h, s.id, web, signal);
      if (signal.aborted) return;
      c.sourceViews.set(s.id, v);
    } catch (e) {
      if (signal.aborted) return;
      c.sourceViews.set(s.id, { id: s.id, problem: problemOf(e), note: message(e), lastCommitAt: null, git: true, behind: 0 });
    }
  }
  const found = await findWorks(b, h, web).catch(() => []);
  if (signal.aborted) return;
  // Пока обходили папки, задание могли убрать или начать заново: прежние места ему уже не нужны.
  for (const q of h.tasks) {
    const works = found.find((t) => t.id === q.id && t.openedAt === q.openedAt)?.works;
    if (works) c.works.set(q.id, works); else c.works.delete(q.id);
  }
  const out = web === 'yes' && await sawRelease(c, h, signal).catch(() => false);
  if (await settleWork(c, h).catch(() => false) || out) await c.save(h);
}

