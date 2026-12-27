import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, RepoSource } from '../src/contract/state.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { createGithub, GithubError, partOf, type Github } from '../src/sources/github.ts';
import { APP, BY, closeAll, draft, engine, fake, no, noGithub, until } from './appWorld.ts';
import { library } from './fakeVitest.ts';
import { g, repo, tmp } from './helpers.ts';

afterEach(closeAll);

const file = (dir: string, id: string): Hero => JSON.parse(readFileSync(join(dir, 'heroes', `${id}.json`), 'utf8')) as Hero;

describe('замена оспоренной атаки', () => {
  const idea = (before: string, after: string, title: string) => ({ title, file: 'src/sum.ts', before, after, hidden: true });
  it('закрыли программу посреди замены — после запуска она доводится, но не бесконечно', async () => {
    const d = repo(APP);
    symlinkSync(library(), join(d, 'node_modules'));
    const f = fake(no, { attacks: () => [idea('a * 2', 'a * 3', 'Удвоение неверно')] });
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 1, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    await e.close();
    // Так выглядит герой, которого закрыли сразу после «оспорить».
    const h = file(e.dir, id);
    const t = h.trials[0]!;
    Object.assign(t.attacks[0]!, { outcome: 'disputed' });
    t.spares = [idea('a + b', 'a - b', 'Сумма неверна')];
    t.replacing = 1;
    const put = (x: Hero): void => writeFileSync(join(e.dir, 'heroes', `${id}.json`), JSON.stringify(x));
    put(h);
    const next = await engine(f, e.dir);
    await until(async () => file(e.dir, id).trials[0]!.replacing === undefined);
    await next.idle();
    const done = (await next.view(id)).trials[0]!;
    expect(done.attacks.map((a) => [a.title, a.outcome])).toEqual([['Удвоение неверно', 'disputed'], ['Сумма неверна', 'blocked']]);
    expect(done.spares).toEqual([]);
    await next.close();
    // Попытки кончились: атаку больше не гоняем, считаем по тому, что есть.
    put({ ...h, trials: [{ ...t, replacing: 3 }] });
    const last = await engine(f, e.dir);
    await until(async () => file(e.dir, id).trials[0]!.replacing === undefined);
    expect((await last.view(id)).trials[0]!.attacks).toHaveLength(1);
    await last.close();
    // Папки при запуске нет — ждём; вернулась — доводим после первой же работы героя.
    renameSync(d, `${d}-away`);
    put({ ...h, trials: [{ ...t, replacing: 1 }] });
    const lost = await engine(f, e.dir);
    await lost.idle();
    expect(file(e.dir, id).trials[0]!.replacing).toBe(1);
    renameSync(`${d}-away`, d);
    await lost.api.assess(id, ['ui'], BY, true);
    await until(async () => file(e.dir, id).trials[0]!.replacing === undefined);
    expect(file(e.dir, id).trials[0]!.attacks.map((a) => a.outcome)).toEqual(['disputed', 'blocked']);
    await lost.close();
    // Копия с GitHub не загрузилась: ждём её, запасные целы.
    put({ ...h, sources: [...h.sources, { id: 'src-two', kind: 'repo', repo: 'o/two', branch: null, closed: false, sizeKb: 1, fetchedAt: null }], trials: [{ ...t, replacing: 1 }] });
    const bare = await engine(f, e.dir);
    await bare.api.reload(id);
    await bare.idle();
    await bare.close();
    expect([file(e.dir, id).trials[0]!.replacing, file(e.dir, id).trials[0]!.spares.length]).toEqual([1, 1]);
    // Согласия на запуск тестов больше нет: считаем без замены, а не висим.
    put({ ...h, testConsent: null, trials: [{ ...t, replacing: 1 }] });
    await engine(f, e.dir);
    await until(async () => file(e.dir, id).trials[0]!.replacing === undefined);
    const over = file(e.dir, id).trials[0]!;
    expect([over.replacing, over.attacks.length, over.spares.length]).toEqual([undefined, 1, 1]);
  }, 120_000);
});

describe('скачивание в папку', () => {
  const world = async (download: Github['download']): Promise<{ e: Awaited<ReturnType<typeof engine>>; id: string; parent: string; again: () => ReturnType<typeof engine> }> => {
    const github: Github = { ...noGithub, download };
    const e = await engine(fake(no), tmp(), github);
    const id = await e.api.addHero(draft('', { sources: [{ id: 'x', kind: 'repo', repo: 'o/r', sizeKb: 1, fetchedAt: null } as RepoSource] }));
    await e.idle();
    return { e, id, parent: tmp(), again: () => engine(fake(no), e.dir, github) };
  };
  const into = (h: { sources: readonly object[] }): string | undefined => (h.sources[0] as RepoSource).into;

  it('закрыли программу — пометка осталась; снова скачивает туда же', async () => {
    let hang = true;
    const seen: string[] = [];
    const w = await world((_r, to, o) => { seen.push(to); if (!hang) { mkdirSync(to); return Promise.resolve(); } return new Promise((_, stop) => o.signal!.addEventListener('abort', () => stop(new GithubError('stopped', 'Остановлено')))); });
    const src = (await w.e.view(w.id)).sources[0]!.id;
    await w.e.api.download(w.id, src, w.parent);
    await until(async () => seen.length === 1);
    await w.e.close();
    expect(into(file(w.e.dir, w.id))).toBe(join(w.parent, 'r'));
    hang = false;
    const next = await w.again();
    expect(into(await next.view(w.id))).toBe(join(w.parent, 'r'));
    await next.api.leftDownload(w.id, src, true);
    await next.idle();
    expect(seen).toEqual([join(w.parent, 'r'), join(w.parent, 'r')]);
    expect((await next.view(w.id)).sources[0]).toMatchObject({ kind: 'folder', path: join(w.parent, 'r') });
    await expect(next.api.leftDownload(w.id, src, true)).rejects.toThrow('уже нет');
  });
  it('остановил человек или не вышло — пометки нет; «не нужно» убирает только недокачанное', async () => {
    let fail = true;
    const w = await world((_r, _to, o) => (fail ? Promise.reject(new GithubError('offline', 'нет сети')) : new Promise((_, stop) => o.signal!.addEventListener('abort', () => stop(new GithubError('stopped', 'Остановлено'))))));
    const src = (await w.e.view(w.id)).sources[0]!.id;
    await w.e.api.download(w.id, src, w.parent);
    await w.e.idle();
    expect(into(await w.e.view(w.id))).toBeUndefined();
    fail = false;
    await w.e.api.download(w.id, src, w.parent);
    await until(async () => into(await w.e.view(w.id)) !== undefined);
    await w.e.close();
    const part = partOf('o/r', join(w.parent, 'r'));
    mkdirSync(part);
    mkdirSync(join(w.parent, 'r'));
    const next = await w.again();
    await next.api.leftDownload(w.id, src, false);
    expect(into(await next.view(w.id))).toBeUndefined();
    expect([existsSync(part), existsSync(join(w.parent, 'r'))]).toEqual([false, true]);
  });
  it('место успели занять — недокачанное не остаётся лежать; у тёзок из разных репозиториев папки разные', async () => {
    const w = await world((_r, _to, o) => new Promise((_, stop) => o.signal!.addEventListener('abort', () => stop(new GithubError('stopped', 'Остановлено')))));
    const src = (await w.e.view(w.id)).sources[0]!.id;
    await w.e.api.download(w.id, src, w.parent);
    await until(async () => into(await w.e.view(w.id)) !== undefined);
    await w.e.close();
    const part = partOf('o/r', join(w.parent, 'r'));
    mkdirSync(part);
    mkdirSync(join(w.parent, 'r'));
    const next = await w.again();
    await next.api.leftDownload(w.id, src, true);
    await next.idle();
    expect([into(await next.view(w.id)), existsSync(part), existsSync(join(w.parent, 'r'))]).toEqual([undefined, false, true]);
    expect(partOf('a/app', '/p/app')).not.toBe(partOf('b/app', '/p/app'));
  });
  it('героя удалили — недокачанное убрано, а вернувшийся о скачивании не напоминает', async () => {
    const w = await world((_r, _to, o) => new Promise((_, stop) => o.signal!.addEventListener('abort', () => stop(new GithubError('stopped', 'Остановлено')))));
    const src = (await w.e.view(w.id)).sources[0]!.id;
    await w.e.api.download(w.id, src, w.parent);
    await until(async () => into(await w.e.view(w.id)) !== undefined);
    await w.e.close();
    const part = partOf('o/r', join(w.parent, 'r'));
    mkdirSync(part);
    const next = await w.again();
    await next.api.removeHero(w.id);
    await until(async () => !existsSync(part));
    expect(existsSync(part)).toBe(false);
    await next.api.restoreHero(w.id);
    expect(into(await next.view(w.id))).toBeUndefined();
  });
  it('настоящий git: недокачанное с прошлого раза убирается, готовое встаёт на место целиком', async () => {
    const root = tmp();
    g(root, 'clone', '-q', '--bare', repo({ 'c.ts': '1' }), 'o/r.git');
    const gh = createGithub({ ...createPrograms(), find: async (n) => (n === 'git' ? '/usr/bin/git' : null) }, createGit(createPrograms()), `file://${root}`);
    const to = join(tmp(), 'r');
    mkdirSync(partOf('o/r', to));
    writeFileSync(join(partOf('o/r', to), 'старое'), '');
    await gh.download('o/r', to, {});
    expect([existsSync(join(to, 'c.ts')), existsSync(join(to, 'старое')), existsSync(partOf('o/r', to))]).toEqual([true, false, false]);
  });
});
