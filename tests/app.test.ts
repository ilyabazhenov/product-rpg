import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Draft, Effort, Hero, HeroView } from '../src/contract/state.ts';
import { createEngine, type Engine } from '../src/app/engine.ts';
import { checkById, checksOf } from '../src/core/checks.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { RunnerError, type Ask, type Reply, type Runner } from '../src/runners/types.ts';
import { GithubError, type Github } from '../src/sources/github.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

const programs = createPrograms();
const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
const APP = {
  'package.json': '{"type":"module","name":"demo","productName":"Демо","dependencies":{},"scripts":{"test":"vitest run"}}',
  '.gitignore': 'node_modules\n.env\n', 'CLAUDE.md': '# Правила\n\nЗапуск тестов: `npm test`.\n',
  'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const quiet = (a: number): number => a * 2;\n',
  'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { quiet, sum } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\nit('молчит', () => { quiet(1); });\n",
};

interface Fake extends Runner { asks: { ids: string[]; a: Ask }[] }
type Say = (id: string, n: number) => Record<string, unknown>;
const none = { file: null, line: null, quote: null, commit: null, command: null, output: null, date: null, url: null, where: null };
const yes = (id: string): Record<string, unknown> => ({ id, verdict: 'да', why: `Есть ${id}`, exceptions: [], evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum' }] });
const no = (id: string): Record<string, unknown> => ({ id, verdict: 'нет', why: `Нет ${id}`, exceptions: [], evidence: [{ ...none, kind: 'searched', where: ['src'] }] });

/** Подставной исполнитель: отвечает по списку проверок из вопроса. */
function fake(say: Say, more: { fail?: (ids: string[], n: number) => void; wait?: () => Promise<void>; attacks?: () => unknown[]; model?: string } = {}): Fake {
  const seen = new Map<string, number>();
  const asks: Fake['asks'] = [];
  return {
    id: 'claude', asks,
    status: async () => ({ id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true }),
    async ask(a): Promise<Reply> {
      const run = /Номер оценки: (\w+)/.exec(a.prompt)![1]!;
      const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
      asks.push({ ids, a });
      await more.wait?.();
      if (a.signal?.aborted) throw new RunnerError('stopped', 'Остановлено');
      const reply = (json: unknown): Reply => ({ json, model: more.model ?? 'claude-opus-5-5', ms: 5, usage: { input: 10, output: 5, usd: 0.01 } });
      if (ids.length === 0) return reply({ run, attacks: more.attacks?.() ?? [] });
      more.fail?.(ids, asks.length);
      return reply({ run, summary: 'Коротко о главном', unreleased: ids.includes('Р1') ? true : null, answers: ids.map((id) => { const n = (seen.get(id) ?? 0) + 1; seen.set(id, n); return say(id, n); }) });
    },
  };
}
const noGithub: Github = {
  status: async () => ({ state: 'missing', login: null }), read: async () => { throw new GithubError('noGh', 'нет gh'); }, repos: async () => [],
  repo: async () => { throw new GithubError('noGh', 'нет gh'); }, fetch: async () => { throw new GithubError('noGh', 'нет gh'); }, download: async () => undefined,
};

const open: Engine[] = [];
afterEach(async () => { for (const e of open.splice(0)) await e.close(); });
async function engine(claude: Runner, dataDir = tmp(), github: Github = noGithub): Promise<Engine & { dir: string; view(id: string): Promise<HeroView> }> {
  const e = await createEngine({ dataDir, programs, onState: () => undefined, runners: { claude }, github });
  open.push(e);
  await e.api.saveSettings({ net: false });
  return { ...e, dir: dataDir, view: async (id) => (await e.api.state()).heroes.find((h) => h.id === id)! };
}
const draft = (path: string, more: Partial<Draft> = {}): Draft => ({ name: 'Демо', about: '', type: 'app', beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path, remote: null }], ...more });
const until = async (f: () => Promise<boolean>): Promise<void> => { for (let i = 0; i < 500 && !(await f()); i += 1) await new Promise((r) => setTimeout(r, 10)); };
const print = (d: string): string => g(d, 'status', '--porcelain', '-uall', '--ignored') + g(d, 'rev-parse', 'HEAD') + readFileSync(join(d, 'src/sum.ts'), 'utf8');

describe('герой', () => {
  it('папка узнаётся, двойника нет, данные переживают перезапуск', async () => {
    const d = repo(APP);
    g(d, 'remote', 'add', 'origin', 'git@github.com:me/demo.git');
    const e = await engine(fake(yes));
    mkdirSync(join(d, 'src/deep'));
    const found = await e.api.inspectFolder(join(d, 'src')).catch((x: Error) => x.message);
    // Временная папка в списке проектов не нужна, поэтому проверяем добавление напрямую.
    expect(found).toContain('временная');
    const id = await e.api.addHero(draft(d, { sources: [{ id: 'x', kind: 'folder', path: d, remote: 'me/demo' }] }));
    await expect(e.api.addHero(draft(d))).rejects.toThrow('Один продукт — один герой');
    await expect(e.api.addHero(draft('/x', { sources: [{ id: 'y', kind: 'repo', repo: 'Me/Demo', branch: null, closed: false, sizeKb: 1, fetchedAt: null }] }))).rejects.toThrow('Один продукт');
    await e.close();
    const again = await engine(fake(yes), e.dir);
    expect(await again.view(id)).toMatchObject({ name: 'Демо', assessedAt: null, level: { level: null } });
  });
  it('папку перенесли — просит новую; удалённого можно вернуть', async () => {
    const d = repo(APP);
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(d));
    renameSync(d, `${d}-2`);
    await e.api.refreshHeroes();
    await e.api.refreshHeroes();
    expect((await e.view(id)).sourceViews[0]).toMatchObject({ problem: 'moved' });
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['ui'], why: expect.stringContaining('больше нет') as string });
    await e.api.removeHero(id);
    expect(await e.view(id)).toBeUndefined();
    await e.api.restoreHero(id);
    expect((await e.view(id)).name).toBe('Демо');
  });
});

describe('оценка', () => {
  it('без согласия не начинается; проходит, проект не меняется, снимок убран', async () => {
    const d = repo(APP);
    put(d, { '.env': 'KEY=1', 'черновик.txt': 'x' });
    const was = print(d);
    const f = fake((id) => (id === 'И8' ? no(id) : yes(id)));
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await expect(e.api.assess(id, ['ui'], BY, false)).rejects.toThrow('прочитает');
    await e.api.assess(id, ['ui', 'sec', 'rel', 'stk', 'tst'], BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(h.left).toBeNull();
    expect(h.assessedAt).not.toBeNull();
    expect(h.unreleased).toBe(true);
    expect(h.summaries.ui).toBe('Коротко о главном');
    expect(h.answers['И8']).toMatchObject({ verdict: 'no', judge: { by: 'model', model: 'claude-opus-5-5', effort: 'high' } });
    expect(h.level.wounds).toContain('И8');
    expect(h.level.stats.tst.level).toBeNull();
    // Живой прогон цитатой кода не доказывается: после повтора — «неизвестно».
    expect(h.answers['И1']!.verdict).toBe('unknown');
    expect(h.answers['Б1']).toMatchObject({ verdict: 'yes', judge: { by: 'program' } });
    expect(h.answers['Т4']).toMatchObject({ judge: { by: 'program' }, verdict: 'na' });
    expect(f.asks.some((x) => x.ids.includes('Б1'))).toBe(false);
    expect(h.runs.at(-1)).toMatchObject({ reason: 'assess', usd: expect.any(Number) as number });
    expect(h.scenes).toEqual([]);
    expect(print(d)).toBe(was);
    expect(readdirSync(join(e.dir, 'snapshots'))).toEqual([]);
    for (const x of f.asks) expect(x.a.dir.startsWith(join(e.dir, 'snapshots'))).toBe(true);
  });
  it('лимит посреди оценки: готовое осталось, остальное можно продолжить', async () => {
    let limited = true;
    const f = fake(no, { fail: (ids) => { if (limited && ids[0]!.startsWith('Р')) throw new RunnerError('limit', 'Лимит исчерпан', 'до 18:00'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui', 'rel'], BY, true);
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['rel'], why: 'Лимит исчерпан', until: 'до 18:00' });
    expect((await e.view(id)).level.stats.ui.level).toBe(0);
    limited = false;
    await e.api.resume(id, null);
    await e.idle();
    expect((await e.view(id)).left).toBeNull();
    expect((await e.view(id)).level.stats.rel.level).toBe(0);
  });
  it('сеть упала на повторе: прежний уровень остаётся, характеристику можно продолжить', async () => {
    let broken = false;
    const f = fake((id) => (broken ? { id: 'чужая' } : yes(id)), { fail: (_, n) => { if (broken && n > 2) throw new RunnerError('failed', 'Нет сети'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['arc'], BY, true);
    await e.idle();
    const was = (await e.view(id)).level.stats.arc;
    f.asks.push({ ids: [], a: f.asks[0]!.a });
    while (f.asks.length > 1) f.asks.pop();
    broken = true;
    await e.api.assess(id, ['arc'], BY, true);
    await e.idle();
    expect((await e.view(id)).level.stats.arc).toEqual(was);
    expect((await e.view(id)).left).toMatchObject({ stats: ['arc'] });
  });
  it('найденный секрет не попадает ни в данные героя, ни в задание', async () => {
    const key = ['sk', 'ant', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('-');
    const d = repo({ ...APP, 'src/key.ts': `export const key = '${key}';\n` });
    const e = await engine(fake((id) => ({ ...no(id), why: `Ключ ${key} лежит в коде`, evidence: [{ ...none, kind: 'quote', file: 'src/key.ts', line: 1, quote: `export const key = '${key}'` }] })));
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.takeQuest(id, 'И8');
    const h = await e.view(id);
    expect(h.answers['И8']!.why).toContain('скрыт');
    expect(JSON.stringify(h)).not.toContain(key);
    expect(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')).not.toContain(key);
  });
  it('источник с чужим номером не удаляется, новый источник требует нового согласия, нечитаемый герой виден', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.addSource(id, { id: 'y', kind: 'folder', path: repo(APP), remote: null });
    expect((await e.view(id)).readers).toEqual([]);
    await expect(e.api.removeSource(id, '../../heroes')).rejects.toThrow('Такого источника');
    expect((await e.view(id)).sources).toHaveLength(2);
    await e.close();
    put(e.dir, { 'heroes/aaaaaaaa-1.json': '{битый', 'heroes/bbbbbbbb-1.json': JSON.stringify({ id: 'bbbbbbbb-1', version: 99, name: 'Из будущего', sources: [], answers: {} }) });
    const again = await engine(fake(no), e.dir);
    expect((await again.api.state()).problems).toHaveLength(2);
    expect((await again.api.state()).heroes).toHaveLength(1);
  });
  it('остановка и закрытие посреди оценки', async () => {
    const e = await engine(fake(no, { wait: () => new Promise((r) => setTimeout(r, 150)) }));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui', 'sp'], BY, true);
    await expect(e.api.assess(id, ['ui'], BY, true)).rejects.toThrow('занят');
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['ui', 'sp'], why: 'Вы остановили оценку' });
  });
  it('сразу столько вопросов, сколько держит исполнитель, без его слова — три', async () => {
    for (const [atOnce, want] of [[undefined, 3], [9, 9]] as const) {
      let now = 0;
      let most = 0;
      const f = fake(no, { wait: async () => { now += 1; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 200)); now -= 1; } });
      const e = await engine(atOnce ? { ...f, atOnce } : f);
      const id = await e.api.addHero(draft(repo(APP)));
      await e.api.assess(id, ['ui', 'sp', 'sec', 'arm', 'rel', 'arc', 'stk', 'agt', 'prt'], BY, true);
      await e.idle();
      expect(most).toBe(want);
      expect((await e.view(id)).left).toBeNull();
    }
  });
  it('ответ изменился, а файлы нет: решает второе мнение', async () => {
    const d = repo(APP);
    let round = 1;
    const f = fake((id, n) => {
      if (id === 'И2') return round === 1 ? yes(id) : n === 2 ? no(id) : yes(id);
      if (id === 'И3') return round === 1 ? yes(id) : no(id);
      return no(id);
    });
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    round = 2;
    commit(d, { 'README.md': 'x' });
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(h.answers['И2']).toMatchObject({ verdict: 'yes', second: expect.stringContaining('не подтвердило') as string });
    expect(h.answers['И3']).toMatchObject({ verdict: 'no', second: expect.stringContaining('подтвердило новый') as string });
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}// правка\n` });
    const asked = f.asks.length;
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).answers['И2']!.second).toBeUndefined();
    expect(f.asks.slice(asked).filter((x) => x.ids.join() === 'И2')).toEqual([]);
  });
  it('прежний файл героя с неполным оспоренным ответом читается, новая оценка не падает', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.dispute(id, 'И8', 'yes', 'Есть');
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as { answers: Record<string, { before: Record<string, unknown> }> };
    h.answers['И8']!.before = { verdict: 'no', why: 'Нет', judge: { by: 'model', runner: 'claude', model: 'm', effort: 'high' }, at: '2026-12-01T00:00:00Z' };
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const again = await engine(fake(yes), e.dir);
    expect((await again.view(id)).answers['И8']!.before).toMatchObject({ id: 'И8', evidence: [] });
    await again.api.assess(id, ['ui'], BY, true);
    await again.idle();
    expect((await again.view(id)).left).toBeNull();
  });
  it('условия проверки сменились: ответ программы устарел, слово пользователя осталось', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть в меню');
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as { answers: Record<string, { checkVersion: number }> };
    for (const k of ['И8', 'И2']) h.answers[k]!.checkVersion = 0;
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const v = await (await engine(fake(no), e.dir)).view(id);
    expect(v.answers['И2']).toMatchObject({ verdict: 'unknown', judge: { by: 'program' } });
    expect(v.answers['И8']).toMatchObject({ verdict: 'yes', why: 'Отмена есть в меню', judge: { by: 'user' }, before: { verdict: 'unknown' } });
  });
  it('условия проверки о библиотеках сменились: пересчёт без исполнителя; слово пользователя, задание и выключенная сеть в силе', async () => {
    const d = repo({ ...APP, 'requirements.txt': 'flask\n' });
    const one = await engine(fake(no));
    const id = await one.api.addHero(draft(d));
    await one.close();
    const file = join(one.dir, `heroes/${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    const old = (k: string, verdict: 'yes' | 'no'): Hero['answers'][string] => ({ id: k, verdict, why: `Прежнее ${k}`, evidence: [], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: 1 });
    h.answers = { Б2: old('Б2', 'yes'), Т4: { ...old('Т4', 'yes'), judge: { by: 'user' }, before: old('Т4', 'yes') } };
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const start = async (net: boolean, f: Fake): Promise<Engine> => {
      put(one.dir, { 'settings.json': JSON.stringify({ ...JSON.parse(readFileSync(join(one.dir, 'settings.json'), 'utf8')) as object, net, welcomed: true }) });
      const e = await createEngine({ dataDir: one.dir, programs, onState: () => undefined, runners: { claude: f }, github: noGithub });
      open.push(e);
      return e;
    };
    const seen = async (e: Engine): Promise<HeroView> => (await e.api.state()).heroes.find((x) => x.id === id)!;
    const quiet = await start(false, fake(no));
    await quiet.api.refreshHeroes();
    await new Promise((r) => setTimeout(r, 300));
    expect((await seen(quiet)).answers['Б2']!.why).toContain('нужна новая оценка');
    await quiet.close();
    const f = fake(no);
    const e = await start(true, f);
    await until(async () => (await seen(e)).answers['Б2']!.why.includes('requirements.txt'));
    const v = await seen(e);
    expect(v.answers['Б2']).toMatchObject({ verdict: 'unknown', gaps: ['requirements.txt: версии не закреплены: flask'], checkVersion: 2 });
    expect(v.answers['Т4']).toMatchObject({ verdict: 'yes', judge: { by: 'user' }, before: { verdict: 'no', why: expect.stringContaining('requirements.txt') as string } });
    expect(Object.keys(v.answers).sort()).toEqual(['Б2', 'Т4']);
    expect(f.asks).toEqual([]);
    await until(async () => readdirSync(join(one.dir, 'snapshots')).length === 0);
    expect(readdirSync(join(one.dir, 'snapshots'))).toEqual([]);
  });
  it('пересчёт без исполнителя ждёт конца оценки, а взятое задание не раздваивает', async () => {
    const d = repo({ ...APP, 'requirements.txt': 'flask\n' });
    const one = await engine(fake(no));
    const id = await one.api.addHero(draft(d));
    await one.close();
    const file = join(one.dir, `heroes/${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    h.answers['Б2'] = { id: 'Б2', verdict: 'no', why: 'Прежнее', evidence: [], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: checkById('Б2')!.version };
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const two = await engine(fake(no), one.dir);
    await two.api.takeQuest(id, 'Б2');
    await two.api.startQuest(id);
    await two.close();
    const taken = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    taken.answers['Б2']!.checkVersion = 1;
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(taken), 'settings.json': JSON.stringify({ ...JSON.parse(readFileSync(join(one.dir, 'settings.json'), 'utf8')) as object, net: true, welcomed: true }) });
    let go = (): void => undefined;
    const wait = new Promise<void>((r) => { go = r; });
    const f = fake(no);
    const ask = f.ask.bind(f);
    f.ask = async (a) => { await wait; return ask(a); };
    const e = await createEngine({ dataDir: one.dir, programs, onState: () => undefined, runners: { claude: f }, github: noGithub });
    open.push(e);
    const seen = async (): Promise<HeroView> => (await e.api.state()).heroes.find((x) => x.id === id)!;
    await e.api.assess(id, ['ui'], BY, true);
    await e.api.refreshHeroes();
    await new Promise((r) => setTimeout(r, 300));
    expect((await seen()).answers['Б2']!.why).toContain('нужна новая оценка');
    go();
    await e.idle();
    await e.api.refreshHeroes();
    await until(async () => (await seen()).answers['Б2']!.why.includes('requirements.txt'));
    const v = await seen();
    expect(v.quest!.plan.checks).toEqual(taken.quest!.plan.checks);
    expect(v.quests.filter((q) => q.checks.includes('Б2')).length).toBeLessThanOrEqual(1);
  });
  it('у двух источников молчание расчёта об одном не теряется; удалённый герой не оставляет копий', async () => {
    const node = repo({ ...APP, 'package.json': '{"name":"x","devDependencies":{"electron":"^43.0.0"}}' });
    const py = repo({ 'requirements.txt': 'flask==1.0\n', 'app.py': 'print(1)\n' });
    const f = fake(no);
    const e = await engine(f);
    const id = await e.api.addHero(draft(node, { sources: [{ id: 'x', kind: 'folder', path: node, remote: null }, { id: 'y', kind: 'folder', path: py, remote: null }] }));
    await e.api.assess(id, ['stk'], BY, true);
    await e.idle();
    expect(f.asks.flatMap((x) => x.ids)).toContain('Т1');
    const copy = join(e.dir, 'repos', `${id}-${(await e.view(id)).sources[0]!.id}`);
    mkdirSync(copy, { recursive: true });
    await e.api.removeHero(id);
    expect(existsSync(copy)).toBe(false);
  });
  it('оспоренный ответ остаётся за пользователем и возвращается', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть в меню');
    expect((await e.view(id)).level.wounds).not.toContain('И8');
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', judge: { by: 'user' }, before: { verdict: 'no' } });
    await e.api.undispute(id, 'И8');
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'no', judge: { by: 'model' } });
  });
});

describe('задание и перепроверка', () => {
  async function ready(say: Say): Promise<{ e: Awaited<ReturnType<typeof engine>>; id: string; d: string; f: Fake }> {
    const d = repo(APP);
    const f = fake(say);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    return { e, id, d, f };
  }
  it('незакоммиченная работа: уровень растёт с пометкой, после коммита пометка снимается', async () => {
    let fixed = false;
    const { e, id, d, f } = await ready((c) => (fixed ? yes(c) : no(c)));
    const first = (await e.view(id)).quests[0]!;
    expect(first).toMatchObject({ checks: ['И8'], wound: true });
    await e.api.takeQuest(id, first.key);
    const link = await e.api.startQuest(id);
    expect(decodeURIComponent(link)).toContain(`folder=${d}`);
    expect(decodeURIComponent(link)).toContain('Задание ProductRPG: Демо');
    await e.api.refreshHeroes();
    expect((await e.view(id)).works).toEqual([]);
    put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 1;\n` });
    fixed = true;
    await e.api.refreshHeroes();
    const work = (await e.view(id)).works[0]!;
    expect(work).toMatchObject({ kind: 'folder', committed: false });
    const asked = f.asks.length;
    await e.api.checkQuest(id, work.path, null, false);
    await e.idle();
    let h = await e.view(id);
    expect(f.asks.slice(asked).map((x) => x.ids)).toEqual([['И8']]);
    expect(f.asks.at(-1)!.a.prompt).not.toContain('Нет И8');
    expect(h.quest).toMatchObject({ state: 'done' });
    expect(h.answers['И8']).toMatchObject({ verdict: 'yes', uncommitted: true });
    expect(h.scenes[0]).toMatchObject({ stat: 'ui', healed: ['И8'] });
    await e.api.seen(id);
    g(d, 'add', '-A');
    commit(d, {});
    await e.api.refreshHeroes();
    h = await e.view(id);
    expect(h.scenes).toEqual([]);
    expect(h.answers['И8']!.uncommitted).toBeUndefined();
  });
  it('работа в отдельной копии: пометка снимается, только когда сделанное попало в продукт', async () => {
    let fixed = false;
    const { e, id, d } = await ready((c) => (fixed ? yes(c) : no(c)));
    await e.api.takeQuest(id, 'И8');
    await e.api.startQuest(id);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(w, { 'src/undo.ts': 'export const undo = 2;\n' });
    g(w, 'mv', 'src/sum.test.ts', 'src/sum2.test.ts');
    fixed = true;
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    await e.api.refreshHeroes();
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', uncommitted: true });
    commit(d, { 'посторонний.txt': '1' });
    await e.api.refreshHeroes();
    expect((await e.view(id)).answers['И8']!.uncommitted).toBe(true);
    // Копия отстала от продукта, и её проверили ещё раз: чужой новый файл — не её работа.
    await e.api.takeQuest(id, 'И8');
    await e.api.copyQuest(id);
    put(w, { 'src/sum.ts': `${APP['src/sum.ts']}// ещё\n` });
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works.find((x) => x.kind === 'worktree')!.path, null, false);
    await e.idle();
    commit(w, {});
    g(d, 'merge', '-q', '--squash', 'fix');
    commit(d, {});
    await e.api.refreshHeroes();
    expect((await e.view(id)).answers['И8']!.uncommitted).toBeUndefined();
  });
  it('взятое задание клик по нему же не стирает, а прошлое возвращается', async () => {
    const { e, id } = await ready(no);
    await e.api.takeQuest(id, 'И8');
    await e.api.editQuest(id, 'Мой текст');
    expect(await e.api.copyQuest(id)).toContain('Задание ProductRPG');
    await e.api.takeQuest(id, 'И8');
    expect((await e.view(id)).quest).toMatchObject({ state: 'sent', text: expect.stringContaining('Мой текст') as string });
    await e.api.takeQuest(id, 'И2');
    expect((await e.view(id)).quest).toMatchObject({ state: 'open', plan: { key: 'И2' } });
    await e.api.bringBackQuest(id);
    expect((await e.view(id)).quest).toMatchObject({ state: 'sent', plan: { key: 'И8' } });
    await e.api.dropQuest(id);
    await e.api.bringBackQuest(id);
    expect((await e.view(id)).quest).toMatchObject({ plan: { key: 'И8' } });
  });
  it('нетронутое задание после новой оценки берётся заново, правленое и начатое — нет; вернуть можно любое', async () => {
    const { e, id } = await ready((c, n) => ({ ...no(c), why: `Нет ${c}, раз ${n}` }));
    await e.api.takeQuest(id, 'И8');
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.takeQuest(id, 'И8');
    expect((await e.view(id)).quest!.text).toContain('Нет И8, раз 2');
    await e.api.takeQuest(id, 'И2');
    await e.api.bringBackQuest(id);
    expect((await e.view(id)).quest!.plan.key).toBe('И8');
    await e.api.bringBackQuest(id);
    expect((await e.view(id)).quest).toMatchObject({ state: 'open', plan: { key: 'И2' } });
    await e.api.takeQuest(id, 'И8');
    await e.api.editQuest(id, 'Мой текст без метки');
    await e.api.takeQuest(id, 'И8');
    expect((await e.view(id)).quest!.text).toBe('Мой текст без метки');
    expect(await e.api.copyQuest(id)).toContain('Задание ProductRPG');
    await e.api.editQuest(id, 'Стёр метку');
    expect(await e.api.copyQuest(id)).toContain('Задание ProductRPG');
  });
  it('герой только с репозиторием GitHub: проверка смотрит свежую версию', async () => {
    const src = repo(APP);
    const hub: Github = { ...noGithub, repo: async () => ({ name: 'o/r', sizeKb: 1, closed: false, branch: 'main' }) as Awaited<ReturnType<Github['repo']>>,
      fetch: async (_r, dir) => { if (!existsSync(join(dir, 'HEAD'))) { mkdirSync(dir, { recursive: true }); g(dir, 'init', '-q', '--bare', '.'); } g(dir, 'fetch', '-q', src, '+refs/heads/*:refs/heads/*', '+HEAD:refs/prpg/head'); } };
    const f = fake(no);
    const e = await engine(f, tmp(), hub);
    const id = await e.api.addHero(draft('', { sources: [{ id: 'x', kind: 'repo', repo: 'o/r', branch: null, closed: false, sizeKb: 1, fetchedAt: null }] }));
    await e.idle();
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.takeQuest(id, 'И8');
    await e.api.copyQuest(id);
    commit(src, { 'src/undo.ts': 'export const undo = 2;\n' });
    let seen = false;
    const ask = f.ask.bind(f);
    f.ask = async (a) => { seen = existsSync(join(a.dir, 'src/undo.ts')); return ask(a); };
    await e.api.checkQuest(id, null, null, false);
    await e.idle();
    expect(seen).toBe(true);
  });
  it('пользователь сам сказал «нет», сделал — ответ проверки заменяет его слова', async () => {
    const { e, id, d } = await ready(yes);
    await e.api.dispute(id, 'И8', 'no', 'Не отменяется');
    await e.api.takeQuest(id, 'И8');
    await e.api.startQuest(id);
    commit(d, { 'src/undo.ts': 'export const undo = 2;\n' });
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest!.state).toBe('done');
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', judge: { by: 'model' } });
  });
  it('опасное починили, а проверить всё нечем: задание закрыто с оговоркой, новый пробел — не закрыто', async () => {
    for (const [gaps, state] of [[['requirements.txt: версии не закреплены: flask'], 'done'], [['requirements.txt: не видно, перечислены ли вложенные библиотеки'], 'failed']] as const) {
      const d = repo({ ...APP, 'requirements.txt': 'flask\n' });
      const first = await engine(fake(no));
      const id = await first.api.addHero(draft(d));
      await first.close();
      const h = JSON.parse(readFileSync(join(first.dir, `heroes/${id}.json`), 'utf8')) as Hero;
      h.answers['Б2'] = { id: 'Б2', verdict: 'no', why: 'Критические или высокие уязвимости в left 1.0.0', evidence: [], gaps: [...gaps], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: checkById('Б2')!.version };
      put(first.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
      const f = fake(no);
      const e = await engine(f, first.dir);
      await e.api.takeQuest(id, 'Б2');
      await e.api.startQuest(id);
      commit(d, { 'a.txt': '1' });
      await e.api.refreshHeroes();
      await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false);
      await e.idle();
      // Второй раз ответ в карточке уже «неизвестно», а помнить надо то, с чем задание брали.
      if (state === 'failed') { commit(d, { 'a.txt': '2' }); await e.api.refreshHeroes(); await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false); await e.idle(); expect((await e.view(id)).quest!.gaps).toEqual({ Б2: gaps }); }
      const v = await e.view(id);
      expect(v.quest).toMatchObject({ state, reason: expect.stringContaining('requirements.txt') as string });
      expect(v.answers['Б2']!.verdict).toBe('unknown');
      expect(f.asks).toEqual([]);
    }
  });
  it('не доделали: уровень на месте, причина названа', async () => {
    const { e, id, d } = await ready(no);
    await e.api.takeQuest(id, 'И8');
    await e.api.startQuest(id);
    commit(d, { 'a.txt': '1' });
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    const h = await e.view(id);
    expect(h.quest).toMatchObject({ state: 'failed', reason: 'Нет И8' });
    expect(h.level.wounds).toContain('И8');
    expect(h.scenes).toEqual([]);
  });
  it('работа в отдельной копии видна и проверяется именно она', async () => {
    const { e, id, d, f } = await ready(no);
    await e.api.takeQuest(id, 'И8');
    await e.api.startQuest(id);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    await e.api.refreshHeroes();
    expect((await e.view(id)).works).toEqual([]);
    put(w, { 'src/undo.ts': 'export const undo = 2;\n' });
    await e.api.refreshHeroes();
    const work = (await e.view(id)).works[0]!;
    expect(work).toMatchObject({ kind: 'worktree', label: 'копия fix' });
    let seen = false;
    const ask = f.ask.bind(f);
    f.ask = async (a) => { seen = existsSync(join(a.dir, 'src/undo.ts')); return ask(a); };
    await e.api.checkQuest(id, work.path, null, false);
    await e.idle();
    expect(seen).toBe(true);
  });
  it('урок берётся у своего героя только с разрешения', async () => {
    const e = await engine(fake((id, n) => (n === 1 && id === 'А3' ? { ...yes(id), evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 2, quote: 'export const quiet' }] } : no(id))));
    const t = await e.api.addHero(draft(repo(APP), { name: 'Учитель' }));
    const id = await e.api.addHero(draft(repo(APP), { name: 'Ученик' }));
    expect((await e.view(id)).noLessons).toContain('изучите');
    for (const x of [t, id]) { await e.api.assess(x, ['arc'], BY, true); await e.idle(); }
    expect((await e.view(id)).lessons).toEqual([]);
    expect((await e.view(id)).noLessons).toContain('не разрешено');
    await e.api.updateHero(t, { mayTeach: true });
    const lesson = (await e.view(id)).lessons[0]!;
    expect(lesson).toMatchObject({ check: 'А3', teacherName: 'Учитель' });
    await e.api.takeLesson(id, lesson.key);
    const q = (await e.view(id)).quest!;
    expect(q.text).toContain('Образец из «Учитель»');
    expect(q.text).toContain('export const quiet');
    expect(q.lesson).toEqual({ teacher: t, check: 'А3' });
  });
});

describe('испытание', () => {
  const idea = (before: string, after: string, title = before) => ({ title, file: 'src/sum.ts', before, after, hidden: true });
  it('бой, пробитая атака, задание, защита и спор', async () => {
    const d = repo(APP);
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
    const was = print(d);
    const f = fake(no, { attacks: () => [idea('a + b', 'a - b', 'Сумма неверна'), idea('a * 2', 'a * 3', 'Удвоение неверно'), idea('нет такого', 'x'), { ...idea('a', 'b'), file: '../../etc/passwd' }] });
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    expect(await e.api.guessTests(id)).toMatchObject({ command: 'npm test', install: null });
    await e.api.trial(id, 11, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    let h = await e.view(id);
    const t = h.trials[0]!;
    expect(t.refused).toBeUndefined();
    expect(t.attacks.map((a) => [a.title, a.outcome])).toEqual([['Сумма неверна', 'blocked'], ['Удвоение неверно', 'missed']]);
    expect(t).toMatchObject({ bet: 11, tests: 2, broken: [], flaky: [] });
    expect(h.answers['К1']).toMatchObject({ verdict: 'yes', judge: { by: 'trial' } });
    expect(h.answers['К6']!.verdict).toBe('unknown');
    expect(h.answers['К2']!.verdict).toBe('no');
    expect(h.answers['А2']!.verdict).toBe('no');
    expect(h.level.stats.tst.level).not.toBeNull();
    expect(print(d)).toBe(was);
    expect(readdirSync(join(e.dir, 'trials'))).toEqual([]);

    await e.api.takeAttack(id, t.attacks[1]!.id);
    await e.api.startQuest(id);
    put(d, { 'src/quiet.test.ts': "import { expect, it } from 'vitest';\nimport { quiet } from './sum.ts';\nit('удваивает', () => expect(quiet(2)).toBe(4));\n" });
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    h = await e.view(id);
    expect(h.quest).toMatchObject({ state: 'done' });
    expect(h.trials[0]!.attacks[1]).toMatchObject({ outcome: 'missed', defended: true });
    expect(h.answers['К6']!.verdict).toBe('unknown');
    await e.api.disputeAttack(id, t.attacks[1]!.id);
    await e.idle();
    expect((await e.view(id)).trials[0]!.attacks[1]!.outcome).toBe('disputed');
  }, 120_000);
  it('падающие тесты: боя нет, причина и задание есть', async () => {
    const d = repo({ ...APP, 'src/bad.test.ts': "import { expect, it } from 'vitest';\nit('сломан', () => expect(1).toBe(2));\n" });
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
    const f = fake(no);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 3, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(h.trials[0]!.refused).toContain('сломан');
    expect(h.answers['К1']!.verdict).toBe('no');
    expect(f.asks).toEqual([]);
    expect(h.quests.map((q) => q.key)).toContain('К1');
  }, 60_000);
  const TYPED = { ...APP, 'package.json': '{"type":"module","name":"demo","devDependencies":{"vitest":"*"},"scripts":{"test":"vitest run"}}', 'tsconfig.json': '{"compilerOptions":{"strict":true,"noEmit":true,"module":"nodenext","allowImportingTsExtensions":true},"include":["src"]}', 'src/n.ts': "export const n: number = 'x';\n" };
  async function typed(d: string): Promise<{ e: Awaited<ReturnType<typeof engine>>; id: string }> {
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 0, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    expect((await e.view(id)).answers['Н2']!.verdict).toBe('no');
    await e.api.takeQuest(id, 'Н2');
    await e.api.copyQuest(id);
    return { e, id };
  }
  it('папка без git: ничего не сделано — задание о типах не закрыто', async () => {
    const d = tmp();
    put(d, TYPED);
    const { e, id } = await typed(d);
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest).toMatchObject({ state: 'failed' });
    expect((await e.view(id)).answers['Н2']!.verdict).toBe('no');
  }, 120_000);
  it('работа в рабочей копии без своих библиотек: берёт их из основной папки', async () => {
    const d = repo(TYPED);
    const { e, id } = await typed(d);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(w, { 'src/n.ts': 'export const n: number = 1;\n' });
    await e.api.refreshHeroes();
    await e.api.checkQuest(id, (await e.view(id)).works.find((x) => x.kind === 'worktree')!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest).toMatchObject({ state: 'done' });
    expect(existsSync(join(w, 'node_modules'))).toBe(false);
  }, 120_000);
  it('остановка посреди боя ничего не оставляет', async () => {
    const d = repo(APP);
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 3, { command: 'sleep 40', install: null }, BY, true);
    await until(async () => (await e.api.state()).jobs[0]?.trial?.phase === 'clean');
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    expect((await e.view(id)).trials).toEqual([]);
    expect(readdirSync(join(e.dir, 'trials'))).toEqual([]);
  });
});

it('у каждой проверки один источник ответа', () => {
  for (const id of ['Б1', 'И1', 'К6', 'А2']) expect(checkById(id)!.by).toMatch(/program|model|trial/);
  expect(checksOf('tst').filter((c) => c.by === 'trial' && !c.reads).map((c) => c.id)).toEqual(['К1', 'К3', 'К6', 'К8', 'К10']);
});
