import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine, type Engine } from '../src/app/engine.ts';
import { createWaits } from '../src/app/waits.ts';
import { STOPPED } from '../src/contract/api.ts';
import type { AppState, Draft, Effort, WaitKind } from '../src/contract/state.ts';
import { createGit, stoppable as stoppableGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import type { Runner } from '../src/runners/types.ts';
import { createGithub, GithubError, type Github, type RepoInfo } from '../src/sources/github.ts';
import { commit, program, repo, tmp } from './helpers.ts';
import { quests, type Quests } from './quests.ts';

const programs = createPrograms();
/** Работа, которая сама не кончится: только по сигналу. */
const hang = (signal?: AbortSignal): Promise<never> => new Promise((_, no) => { signal?.addEventListener('abort', () => no(new GithubError('stopped', 'Запрос к GitHub остановлен')), { once: true }); });
/** Работа, которая не слушает и сигнала. */
const deaf = (): Promise<never> => new Promise(() => undefined);

describe('ожидание', () => {
  it('видно, пока идёт; отмена отвечает сразу, даже если работа её не слышит', async () => {
    let told = 0; const w = createWaits(() => { told += 1; });
    let heard: AbortSignal | null = null;
    const job = w.run('repos', (s) => { heard = s; return deaf(); });
    expect(w.list().map((x) => x.kind)).toEqual(['repos']); expect(told).toBe(1);
    // Из окна может прийти что угодно: незнакомое не отменяет ничего.
    for (const k of ['claude', '', undefined] as WaitKind[]) w.cancel(k); expect(heard!.aborted).toBe(false);
    w.cancel('repos'); await expect(job).rejects.toThrow(STOPPED);
    expect([heard!.aborted, w.list(), told]).toEqual([true, [], 2]);
  });
  it('зависшее прерывается само и говорит об этом, а не «Остановлено»', async () => {
    const w = createWaits(() => undefined, { repo: 30 });
    await expect(w.run('repo', deaf)).rejects.toThrow('слишком долго'); expect(w.list()).toEqual([]);
  });
  it('у каждого вида есть предел', async () => {
    vi.useFakeTimers();
    try {
      for (const kind of ['runners', 'heroes', 'recount', 'claude', 'repos', 'repo', 'type', 'folder', 'tests', 'start', 'cleanup'] satisfies WaitKind[]) {
        const over = createWaits(() => undefined).run(kind, deaf).then(() => 'ответ', (e: Error) => e.message);
        await vi.advanceTimersByTimeAsync(10 * 60_000); expect([kind, await over]).toEqual([kind, expect.stringContaining('слишком долго')]);
      }
    } finally { vi.useRealTimers(); }
  });
  it('ответ и своя ошибка доходят как есть; два одного вида — одна строка, отмена общая', async () => {
    const w = createWaits(() => undefined);
    expect(await w.run('folder', async () => 7)).toBe(7);
    await expect(w.run('folder', async () => { throw new Error('Такой папки нет'); })).rejects.toThrow('Такой папки нет');
    const two = [w.run('heroes', deaf), w.run('heroes', deaf)].map((p) => p.catch((e: Error) => e.message));
    expect(w.list()).toHaveLength(1); w.cancel('heroes'); expect(await Promise.all(two)).toEqual([STOPPED, STOPPED]);
  });
});

const info = (name: string): RepoInfo => ({ name, sizeKb: 1, closed: false, branch: 'main', pushedAt: null, about: '', language: null, issues: true });
/** GitHub, который отвечает, пока не велят зависнуть. */
function hub() {
  const s = { stuck: false, asked: 0, broken: 0, pulls: [] as unknown[] };
  const answer = async <T>(v: T, signal?: AbortSignal): Promise<T> => { s.asked += 1; if (!s.stuck) return v; signal?.addEventListener('abort', () => { s.broken += 1; }); return hang(signal); };
  const github: Github = {
    status: (x) => answer({ state: 'ready' as const, login: 'me' }, x), read: (p, _n, x) => answer(p.includes('/pulls') ? s.pulls : [], x), repos: (x) => answer([info('me/demo')], x), repo: (l, x) => answer(info(l), x),
    fetch: async () => { throw new GithubError('offline', 'Нет связи с GitHub'); }, download: async () => undefined,
  };
  return { s, github };
}
const claude = (status?: Runner['status']): Runner => ({ id: 'claude', status: status ?? (async () => ({ id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true })), ask: async () => { throw new Error('не звали'); } });
const open: Engine[] = [];
afterEach(async () => { vi.unstubAllEnvs(); for (const e of open.splice(0)) await e.close(); });
type Test = Engine & Quests & { dir: string; now(): Promise<AppState>; hero: Quests['view']; waits(): Promise<WaitKind[]> };
async function engine(github: Github, dir = tmp(), runner = claude()): Promise<Test> {
  const e = await createEngine({ dataDir: dir, programs, onState: () => undefined, runners: { claude: runner, codex: { ...claude(), id: 'codex', status: async () => ({ ...(await claude().status()), id: 'codex' }) } }, github });
  open.push(e);
  const now = (): Promise<AppState> => e.api.state();
  const own = quests(e.api);
  return { ...e, ...own, dir, now, hero: own.view, waits: async () => (await now()).waits.map((w) => w.kind) };
}
const quiet = (e: Test) => expect.poll(() => e.waits(), { timeout: 10_000 }).toEqual([]);
const draft = (path: string, remote: string | null = null): Draft => ({ name: 'Демо', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path, remote }] });
const said = (p: Promise<unknown>): Promise<string> => p.then(() => 'ответ', (e: Error) => e.message);
const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
/** Герой с заданием в работе, где уже есть что проверять. */
async function sent(e: Test, name: string): Promise<{ id: string; dir: string }> {
  const dir = repo({ 'src/a.ts': 'export const a = 1;\n' }); const id = await e.api.addHero(draft(dir, name));
  await e.show(id, 'Р4'); await e.start(id); commit(dir, { 'src/b.ts': 'export const b = 1;\n' }); await quiet(e); await e.api.refreshHeroes();
  return { id, dir };
}

describe('сценарии', () => {
  it('поиск на GitHub: видно и прерывается, запрос обрывается вместе с ним', async () => {
    const { s, github } = hub(); const e = await engine(github); await quiet(e); s.stuck = true;
    for (const [kind, ask] of [['repos', () => e.api.repos()], ['repo', () => e.api.inspectRepo('me/demo')], ['type', () => e.api.inspectRepo('me/demo', 'type')], ['runners', () => e.api.refreshRunners()]] as const) {
      const { broken } = s; const job = said(ask());
      await expect.poll(() => e.waits()).toEqual([kind]); await e.api.cancelWait(kind);
      expect([kind, await job, s.broken > broken, await e.waits()]).toEqual([kind, STOPPED, true, []]);
    }
  });
  it('поиск программ: известные видны сразу, после отмены остаются, GitHub «не проверен», повтор узнаёт всё', async () => {
    const { s, github } = hub(); s.stuck = true; const e = await engine(github);
    await expect.poll(async () => (await e.now()).runners.map((r) => r.id)).toEqual(['claude', 'codex']);
    expect((await e.now()).runnersAt).toBeNull(); await e.api.cancelWait('runners'); await quiet(e);
    expect([(await e.now()).runners.length, (await e.now()).github.state, (await e.now()).runnersAt === null]).toEqual([2, 'stopped', false]);
    s.stuck = false; await e.api.refreshRunners(); expect((await e.now()).github).toMatchObject({ state: 'ready', login: 'me' });
  });
  it('второй поиск программ ждёт первого, а не запускает ещё один', async () => {
    let n = 0; const { github } = hub(); const e = await engine(github, tmp(), claude(async () => { n += 1; await new Promise((r) => setTimeout(r, 50)); return { id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true }; }));
    await quiet(e); n = 0; await Promise.all([e.api.refreshRunners(), e.api.refreshRunners(), e.api.refreshRunners()]); expect(n).toBe(1);
  });
  it('обход героев: прерванный оставляет прежнее, а сам GitHub пять минут не тревожит', async () => {
    const { s, github } = hub(); const e = await engine(github); await e.api.saveSettings({ welcomed: true, net: true });
    const { id, dir } = await sent(e, 'me/walk'); const was = await e.hero(id); expect(was.works).toHaveLength(1);
    s.stuck = true; commit(dir, { 'src/c.ts': 'export const c = 1;\n' });
    const job = e.api.refreshHeroes(); await expect.poll(() => e.waits()).toEqual(['heroes']); await e.api.cancelWait('heroes'); await job;
    expect([(await e.hero(id)).works, (await e.hero(id)).sourceViews[0]!.problem]).toEqual([was.works, null]);
    const { asked } = s; await e.api.refreshHeroes(); expect(s.asked).toBe(asked);
  });
  it('GitHub не тревожим или он не ответил — найденная там работа не пропадает и не подменяется папкой', async () => {
    const { s, github } = hub(); const e = await engine(github); await e.api.saveSettings({ welcomed: true, net: true });
    s.pulls = [{ number: 7, updated_at: new Date(Date.now() + 60_000).toISOString(), head: { ref: 'fix', repo: { full_name: 'me/pulls' } } }];
    const { id } = await sent(e, 'me/pulls'); const kinds = async (): Promise<string[]> => (await e.hero(id)).works.map((w) => w.kind); expect(await kinds()).toEqual(['folder', 'branch']);
    s.stuck = true; const job = e.api.refreshHeroes(); await e.api.cancelWait('heroes'); await job; await e.api.refreshHeroes(); expect(await kinds()).toEqual(['folder', 'branch']);
    // Сеть выключили совсем — и веток с GitHub больше нет.
    await e.api.saveSettings({ net: false }); await e.api.refreshHeroes(); expect(await kinds()).toEqual(['folder']);
  });
  it('новый герой виден сразу, хотя его копия ещё загружается', async () => {
    const { github } = hub(); const e = await engine({ ...github, fetch: (_r, _d, o) => hang(o.signal) }); await quiet(e); const d = draft(repo());
    const id = await e.api.addHero({ ...d, sources: [...d.sources, { id: 'y', kind: 'repo', repo: 'me/copy', branch: null, closed: false, sizeKb: 1, fetchedAt: null }] });
    expect((await e.now()).jobs).toHaveLength(1); await expect.poll(async () => (await e.hero(id)).sourceViews[0]!.lastCommitAt).not.toBeNull();
  });
  it('«Проверить задание» отвечает сразу, хотя GitHub молчит; проверку видно и можно остановить', async () => {
    const { s, github } = hub(); const e = await engine(github); await e.api.saveSettings({ welcomed: true, net: true });
    const { id } = await sent(e, 'me/check'); const { path } = (await e.hero(id)).works[0]!; s.stuck = true;
    const began = Date.now(); await e.check(id, path, BY, true); expect(Date.now() - began).toBeLessThan(1_000);
    await expect.poll(async () => (await e.now()).jobs[0]).toMatchObject({ kind: 'recheck', note: 'Смотрю, что изменилось' }); expect((await e.hero(id)).quest!.state).toBe('checking');
    await e.api.stop((await e.now()).jobs[0]!.id); await e.idle();
    expect((await e.hero(id)).quest).toMatchObject({ state: 'sent', reason: 'Вы остановили проверку' }); expect((await e.hero(id)).works[0]!.path).toBe(path);
  });
  it('отменили начало задания — оно осталось невзятым', async () => {
    const { github } = hub(); const e = await engine(github); const id = await e.api.addHero(draft(repo())); await quiet(e); await e.show(id, 'Р4');
    for (const ask of [() => e.start(id), () => e.copy(id)]) {
      const job = said(ask()); await e.api.cancelWait('start'); expect(await job).toBe(STOPPED);
      await new Promise((r) => setTimeout(r, 200)); expect((await e.hero(id)).quest).toMatchObject({ state: 'open', openedAt: null });
    }
    expect(await e.start(id)).toMatch(/^claude:/); expect((await e.hero(id)).quest!.state).toBe('sent');
  });
  it('папка: чтение прерывается, источник у героя прежний', async () => {
    const { github } = hub(); const e = await engine(github); const dir = repo(); const id = await e.api.addHero(draft(dir)); await quiet(e); const own = (await e.hero(id)).sources[0]!.id;
    for (const ask of [() => e.api.inspectFolder(dir), () => e.api.moveFolder(id, own, repo())]) { const job = said(ask()); await e.api.cancelWait('folder'); expect(await job).toBe(STOPPED); }
    expect((await e.hero(id)).sources).toHaveLength(1); expect((await e.hero(id)).sources).toMatchObject([{ kind: 'folder', path: dir }]);
  });
  it('папки Claude: поиск прерывается', async () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', tmp()); const { github } = hub(); const e = await engine(github); await quiet(e);
    const job = said(e.api.claudeProjects()); expect(await e.waits()).toEqual(['claude']); await e.api.cancelWait('claude'); expect(await job).toBe(STOPPED);
  });
  it('уборка остатков: отменённая не трогает того, до чего не дошла', async () => {
    const { github } = hub(); const dir = tmp(); for (const n of ['one', 'two', 'three']) mkdirSync(join(dir, 'trials', n), { recursive: true });
    const e = await engine(github, dir); await quiet(e); const n = (await e.now()).leftovers.length; expect(n).toBe(3);
    const job = said(e.api.removeLeftovers()); await e.api.cancelWait('cleanup'); expect(await job).toBe(STOPPED);
    await expect.poll(async () => (await e.now()).leftovers.length).toBeGreaterThan(0);
    await e.api.removeLeftovers(); expect((await e.now()).leftovers).toEqual([]);
  });
  it('закрытие не ждёт зависшего', async () => {
    const { s, github } = hub(); s.stuck = true; const e = await engine(github); const job = said(e.api.repos()); const began = Date.now(); await e.close();
    expect([await job, Date.now() - began < 2_500]).toEqual([STOPPED, true]);
  });
});

describe('программы', () => {
  it('отмена закрывает саму программу gh, а не только перестаёт её ждать', async () => {
    const bin = tmp(); const pid = join(bin, 'pid'); program(bin, 'gh', `echo $$ > '${pid}'; exec sleep 60`);
    const own = createPrograms(bin);
    const github = createGithub(own, createGit(own));
    for (const ask of [(s: AbortSignal) => github.repos(s), (s: AbortSignal) => github.repo('me/demo', s), (s: AbortSignal) => github.status(s), (s: AbortSignal) => github.read('user', false, s)]) {
      const stop = new AbortController(); writeFileSync(pid, ''); const job = said(ask(stop.signal));
      await expect.poll(() => existsSync(pid) && readFileSync(pid, 'utf8').trim(), { timeout: 10_000 }).toMatch(/^\d+$/); const n = Number(readFileSync(pid, 'utf8'));
      stop.abort(); expect(await job).toContain('остановлен');
      await expect.poll(() => { try { process.kill(n, 0); return true; } catch { return false; } }).toBe(false);
    }
  });
  it('git под сигналом прерывается', async () => {
    const stop = new AbortController(); stop.abort(); const r = await stoppableGit(createGit(programs), stop.signal)(repo(), ['log']); expect(r.stopped).toBe('signal');
  });
});
