import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { socketPath } from '../src/app/agents.ts';
import { createEngine, type Engine } from '../src/app/engine.ts';
import type { Attack, Effort, Hero, HeroView, Quest, RunRecord, TaskView, Trial } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer, Verdict } from '../src/core/types.ts';
import { RunnerError } from '../src/runners/types.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { GithubError, type Github } from '../src/sources/github.ts';
import { fake, type Fake } from './fakeRunner.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';
import { dropUsers, socketUser, type User } from './socketUser.ts';

const KIT = kitOf('app');
const AT = '2026-12-02T10:00:00.000Z';
const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
const no = async (): Promise<never> => { throw new GithubError('noGh', 'нет gh'); };
const github: Github = { status: async () => ({ state: 'missing', login: null }), read: no, repos: async () => [], repo: no, fetch: no, download: async () => undefined };

const answer = (id: string, verdict: Verdict = 'no', more: Partial<Answer> = {}): Answer => ({ id, verdict, why: `Нет ${id}`, evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version, ...more });
const run = (more: Partial<RunRecord> = {}): RunRecord => ({ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['ui'], input: 0, output: 0, usd: null, ...more });
const hero = (id: string, path: string, more: Partial<Hero> = {}): Hero => ({
  version: 1, id: `hero-${id}`, name: id, about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: `src-${id}`, kind: 'folder', path, remote: null }], createdAt: '2026-12-01T10:00:00.000Z', summaries: {}, unreleased: false, assessedAt: AT,
  answers: Object.fromEntries(['И8', 'И2', 'И3'].map((c) => [c, answer(c)])), assessedHeads: {}, runs: [run()], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: ['claude'], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null, ...more,
});
const quest = (key: string, state: Quest['state'], more: Partial<Quest> = {}): Quest => ({ id: `q-${key}-${state}`, plan: { key, checks: [key], title: `Задание ${key}`, why: 'Почему', wound: false, gains: [] }, text: `Текст ${key}`, state, openedAt: state === 'open' ? null : '2026-12-03T10:00:00.000Z', base: {}, ...more });

const engines: Engine[] = [];
afterEach(async () => { dropUsers(); for (const e of engines.splice(0)) await e.close(); });
type Test = Engine & { dir: string; f: Fake; view(id?: string): Promise<HeroView>; task(id: string): Promise<TaskView | undefined>; saved(id?: string): Hero; agent(cwd: string | null): Promise<User> };
async function engine(heroes: Hero[], f: Fake = fake('И8', 'И2', 'И3'), settings: object = {}, dir = tmp()): Promise<Test> {
  put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, agents: true, agentsSubmit: true, ...settings }), ...Object.fromEntries(heroes.map((h) => [`heroes/${h.id}.json`, JSON.stringify(h)])) });
  const e = await createEngine({ dataDir: dir, programs: createPrograms(), onState: () => undefined, runners: { claude: f }, github });
  engines.push(e);
  const view = async (id = 'hero-one'): Promise<HeroView> => (await e.api.state()).heroes.find((h) => h.id === id)!;
  return { ...e, dir, f, view, task: async (id) => (await view()).tasks.find((q) => q.id === id), saved: (id = 'hero-one') => JSON.parse(readFileSync(join(dir, 'heroes', `${id}.json`), 'utf8')) as Hero, agent: (cwd) => socketUser(socketPath(dir), cwd) };
}
const code = (): string => repo({ 'src/a.ts': 'export const a = 1;\n' });
async function one(more: Partial<Hero> = {}, f?: Fake, settings?: object): Promise<{ e: Test; d: string; u: User }> {
  const d = code();
  const e = await engine([hero('one', d, more)], f, settings);
  return { e, d, u: await e.agent(d) };
}
const take = async (u: User, task = 'И8', more: object = {}): Promise<string> => { const r = await u.tool('take_task', { task, ...more }); expect(r.bad, r.text).toBe(false); return /Номер задания: (q-[\w-]+)/.exec(r.text)![1]!; };
const refused = async (u: User, task: string, more: object = {}): Promise<string> => { const r = await u.tool('submit_task', { task, ...more }); expect(r.bad, r.text).toBe(true); return r.text; };
const sent = async (u: User, task: string, more: object = {}): Promise<void> => { const r = await u.tool('submit_task', { task, ...more }); expect(r.bad, r.text).toBe(false); };
/** Держать ответ исполнителя, пока не отпустим. */
const hold = (f: Fake): (() => void) => { let go = (): void => undefined; f.hold = new Promise((r) => { go = r; }); return () => { f.hold = null; go(); }; };

describe('взять и сдать', () => {
  it('взял, поправил, сдал, подождал — засчитано, и видно, что сдал агент', async () => {
    const { e, d, u } = await one();
    const text = await u.tool('take_task', { task: 'И8' });
    expect(text.text).toMatch(/^Ответ ProductRPG[\s\S]+Номер задания: q-[\s\S]+Задание ProductRPG: one/);
    const id = await take(u);
    expect((await e.api.state()).agents.last).toMatchObject({ who: 'Claude Code', did: { what: 'take', hero: 'one' } });
    expect((await u.tool('list_tasks')).text).toContain(`Уже в работе, номер ${id}`);
    commit(d, { 'src/b.ts': 'export const b = 1;\n' });
    e.f.bad.delete('И8');
    const go = hold(e.f);
    await sent(u, id);
    expect((await e.api.state()).jobs[0]).toMatchObject({ kind: 'recheck', quest: id, agent: 'Claude Code' });
    expect(await refused(u, id)).toContain('уже проверяют');
    expect((await u.tool('get_task', { task: id })).text).toContain('Работу проверяют');
    const wait = u.tool('get_task', { task: 'И8', wait: true });
    setTimeout(go, 100);
    expect((await wait).text).toMatch(/Засчитано\.[\s\S]*уровень \d+ из 100/);
    await e.idle();
    const h = e.saved();
    expect(h.tasks[0]).toMatchObject({ state: 'done', agent: { name: 'Claude Code', runs: 1, sent: true } });
    expect(h.runs.at(-1)).toMatchObject({ reason: 'recheck', agent: 'Claude Code', by: BY, quest: { id }, end: { how: 'accepted' } });
    expect(h.answers['И8']!.verdict).toBe('yes');
    expect(await refused(u, id)).toContain('уже засчитано');
    expect((await e.api.state()).agents.last).toMatchObject({ did: { what: 'submit', hero: 'one' } });
  });
  it('без разрешения — отказ, а читать можно, как раньше; доступ выключили — разрешение ушло вместе с ним', async () => {
    const { e, d, u } = await one({ tasks: [quest('И2', 'sent')] }, undefined, { agentsSubmit: 'true' });
    expect((await e.api.state()).settings.agentsSubmit).toBe(false);
    for (const [t, task] of [['take_task', 'И8'], ['submit_task', 'q-И2-sent']] as const) expect(await u.tool(t, { task })).toMatchObject({ bad: true, text: expect.stringContaining('не разрешил') as string });
    expect((await u.tool('get_task', { task: 'И8' })).text).toContain('человек нажмёт там «Проверить работу»');
    await e.api.saveSettings({ agentsSubmit: true });
    await take(u);
    await e.api.saveSettings({ agents: false });
    expect((await e.api.state()).settings).toMatchObject({ agents: false, agentsSubmit: false });
    await e.api.saveSettings({ agentsSubmit: true });
    expect((await e.api.state()).settings.agentsSubmit).toBe(false);
    await e.api.saveSettings({ agents: true });
    expect((await (await e.agent(d)).tool('take_task', { task: 'И3' })).bad).toBe(true);
    expect(e.f.asked).toBe(0);
  });
  it('не засчитали — агент видит причину и текст; без правок второй раз не берём, с правкой внутри нового файла — да', async () => {
    const { e, d, u } = await one();
    const id = await take(u);
    put(d, { 'src/new.ts': 'export const n = 1;\n' });
    await sent(u, id);
    await e.idle();
    const said = (await u.tool('get_task', { task: id })).text;
    expect(said).toMatch(/Пока не засчитано\.\n> Нет И8\nИсправьте и сдайте снова: submit_task\. Агентам осталось попыток: 4\./);
    expect(said).toContain('Задание ProductRPG: one');
    const asked = e.f.asked;
    expect(await refused(u, id)).toContain('С прошлой проверки в коде ничего не изменилось');
    expect(e.f.asked).toBe(asked);
    put(d, { 'src/new.ts': 'export const n = 2;\n' });
    e.f.bad.delete('И8');
    await sent(u, id);
    await e.idle();
    expect(await e.task(id)).toMatchObject({ state: 'done', agent: { runs: 2 } });
  });
  it('взял повторно — точка отсчёта прежняя; двое сразу — одно задание', async () => {
    const { e, d, u } = await one();
    const [a, b] = await Promise.all([take(u), take(await e.agent(d))]);
    expect(a).toBe(b);
    const was = e.saved().tasks[0]!;
    commit(d, { 'src/b.ts': '1' });
    expect(await take(u)).toBe(a);
    await e.idle();
    expect(e.saved().tasks).toEqual([was]);
  });
});

describe('что агенту сдавать нельзя', () => {
  it('описание выпуска живёт на GitHub: Р11 сдают и с прежним кодом, а Ц11 — нет', async () => {
    const d = code();
    const base = { base: { 'src-one': g(d, 'rev-parse', 'HEAD') } };
    const e = await engine([hero('one', d, { answers: { Р11: answer('Р11', 'no', base), Ц11: answer('Ц11', 'no', base) } })], fake('Р11', 'Ц11'));
    const u = await e.agent(d);
    expect(await refused(u, await take(u, 'Ц11'))).toContain('по этому же коду');
    expect(e.f.asked).toBe(0);
    await sent(u, await take(u, 'Р11'));
    await e.idle();
    expect(e.f.asked).toBeGreaterThan(0);
  });
  it('нужен запуск тестов: взять можно, сдаёт человек, даже если на команду он согласился', async () => {
    const attack: Attack = { id: 'a1', title: 'Скидка дважды', file: 'src/a.ts', before: 'x * 1', after: 'x * 2', outcome: 'missed', by: null };
    const trial: Trial = { id: 't', at: AT, bet: 5, command: 'touch ran', attacks: [attack], tests: 3, flaky: [], broken: [], ms: 1, oneRunMs: 1, by: null, spares: [] };
    const mark = join(tmp(), 'ran');
    const { e, d, u } = await one({ answers: { К1: answer('К1', 'no', { judge: { by: 'trial' } }), К6: answer('К6', 'no', { judge: { by: 'trial' } }) }, trials: [trial], testCommand: `touch ${mark}`, testConsent: `touch ${mark}` });
    for (const key of ['К1', 'К6:a1']) {
      const r = await u.tool('take_task', { task: key });
      expect(r.text).toContain('надо запускать тесты, поэтому, когда закончите, попросите человека');
      commit(d, { [`src/${key.length}.ts`]: '1' });
      expect(await refused(u, /Номер задания: (q-[\w-]+)/.exec(r.text)![1]!)).toContain('запуск тестов подтверждает человек в окне');
    }
    await e.idle();
    expect((await e.view()).runs).toHaveLength(1);
    expect(() => readFileSync(mark)).toThrow();
  });
  it('черновик человека и урок — ни по ключу, ни по номеру; то, что человек уже начал, — можно, и оно не сдвигается', async () => {
    const draft = quest('И8', 'open', { edited: true, text: 'Мой черновик' });
    const lesson = quest('И2', 'sent', { lesson: { teacher: 'hero-x', check: 'И2' }, text: 'Секрет соседа' });
    const { e, d, u } = await one({ tasks: [draft, lesson, quest('И3', 'sent', { text: 'Моя правка', edited: true })] });
    expect(await u.tool('take_task', { task: 'И8' })).toMatchObject({ bad: true, text: expect.stringContaining('правит человек') as string });
    const all: string[] = [];
    for (const id of [draft.id, lesson.id]) { all.push(await refused(u, id)); const r = await u.tool('get_task', { task: id, wait: true }); expect(r.bad).toBe(true); all.push(r.text); }
    expect(all.join()).not.toMatch(/черновик|Секрет соседа/);
    const mine = await u.tool('take_task', { task: 'И3' });
    expect(mine.text).toContain('Номер задания: q-И3-sent');
    expect(mine.text).not.toContain('Моя правка');
    expect(await e.task('q-И3-sent')).toMatchObject({ text: 'Моя правка', openedAt: '2026-12-03T10:00:00.000Z' });
    commit(d, { 'src/b.ts': '1' });
    await sent(u, 'q-И3-sent');
    await e.idle();
    expect(await e.task('q-И3-sent')).toMatchObject({ state: 'failed', text: 'Моя правка', agent: { runs: 1, sent: true } });
    expect((await e.view()).tasks.map((q) => q.state)).toEqual(['open', 'sent', 'failed']);
  });
  it('согласия на чтение кода нет — отказ со словами, что нажать, и согласие не появилось', async () => {
    const { e, d, u } = await one({ readers: [] });
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    expect(await refused(u, id)).toMatch(/ещё не разрешил исполнителю .+ читать «one»\. Попросите человека нажать «Проверить работу»/);
    await e.idle();
    expect(e.saved().readers).toEqual([]);
    expect(e.f.asked).toBe(0);
  });
  it('название подключения по API не отдаём: без своего названия это адрес', async () => {
    const api = { id: 'api-demo1', name: 'llm.example:8080', kind: 'other', url: 'https://llm.example:8080/v1', model: 'm' };
    const { d, u } = await one({ runs: [run({ by: { runner: 'api-demo1', model: 'm', effort: 'high' } })] }, undefined, { apis: [api] });
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    const said = await refused(u, id);
    expect(said).toContain('исполнителю по API читать');
    expect(said).not.toContain('llm.example');
  });
  it('чужой герой, неизвестный номер, не взятое — отказ', async () => {
    const [a, b] = [code(), code()];
    const e = await engine([hero('one', a), hero('two', b, { tasks: [quest('И8', 'sent')] })]);
    const u = await e.agent(a);
    for (const id of ['q-И8-sent', 'И8', 'q-нет']) expect(await refused(u, id)).toContain('с таким номером у «one» нет');
    expect(await refused(u, 'q-И8-sent', { hero: 'two' })).toContain('среди доступных вам нет');
    expect((await e.view('hero-two')).tasks[0]!.state).toBe('sent');
  });
});

/** Герой, у которого ответ помнит коммит. */
async function rated(more: Partial<Answer> = {}, f?: Fake): Promise<{ e: Test; d: string; u: User }> {
  const d = code();
  const e = await engine([hero('one', d, { answers: { И8: answer('И8', 'no', { base: { 'src-one': g(d, 'rev-parse', 'HEAD') }, ...more }) } })], f);
  return { e, d, u: await e.agent(d) };
}
describe('исправили до того, как взяли', () => {
  it('код новее ответа — принимаем, закоммичен он или нет; повтор без правок — нет', async () => {
    for (const save of [put, commit]) {
      const { e, d, u } = await rated();
      save(d, { 'src/a.ts': 'export const a = 2;\n' });
      const id = await take(u);
      await sent(u, id);
      await e.idle();
      expect(await e.task(id)).toMatchObject({ state: 'failed', agent: { runs: 1 } });
      const asked = e.f.asked;
      expect(await refused(u, id)).toContain('С прошлой проверки в коде ничего не изменилось');
      expect(e.f.asked).toBe(asked);
    }
  });
  it('пустой коммит кода не меняет', async () => {
    const { e, d, u } = await rated();
    commit(d, {});
    expect(await refused(u, await take(u))).toContain('по этому же коду');
    expect(e.f.asked).toBe(0);
  });
  it('у прежнего ответа коммита нет — верим один раз', async () => {
    for (const base of [null, undefined, { 'src-one': 'f'.repeat(40) }, { 'src-one': '--upload-pack=x' }]) {
      const { e, u } = await rated({ base: base as never });
      const id = await take(u);
      await sent(u, id);
      await e.idle();
      expect(await refused(u, id)).toContain('С прошлой проверки в коде ничего не изменилось');
    }
  });
  it('ответ по незакоммиченному помнит сам код: следующее задание по нему без правок не сдать', async () => {
    const { e, d, u } = await rated();
    const id = await take(u);
    put(d, { 'src/a.ts': 'export const a = 2;\n' });
    await sent(u, id);
    await e.idle();
    expect(e.saved().answers['И8']).toMatchObject({ base: null, print: expect.any(String) as string });
    await e.api.dropQuest('hero-one', id);
    const next = await take(u);
    expect(next).not.toBe(id);
    expect(await refused(u, next)).toContain('по этому же коду');
    put(d, { 'src/a.ts': 'export const a = 3;\n' });
    await sent(u, next);
  });
  it('сдал из копии, не засчитали — нетронутая папка продукта уже не работа', async () => {
    const { e, d, u } = await rated();
    const id = await take(u);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(w, { 'src/a.ts': 'export const a = 2;\n' });
    await sent(u, id, { place: 'копия fix' });
    await e.idle();
    expect((await e.task(id))!.state).toBe('failed');
    expect(await refused(u, id, { place: d.split('/').at(-1)! })).toContain('с начала задания ничего не изменилось');
  });
});

describe('пределы', () => {
  it('ничего не меняли с начала — отказ без исполнителя; правка той же длины — уже работа', async () => {
    const { e, d, u } = await rated();
    const id = await take(u);
    expect(await refused(u, id)).toContain('с начала задания ничего не изменилось, и оценка дана по этому же коду');
    expect([e.f.asked, (await e.view()).runs.length, (await e.task(id))!.agent!.runs]).toEqual([0, 1, 0]);
    put(d, { 'src/a.ts': 'export const a = 3;\n' });
    await sent(u, id);
    await e.idle();
    expect(e.f.asked).toBeGreaterThan(0);
  });
  it('папка без git: сравнить не с чем, держит число запусков; шестой — отказ и после перезапуска', async () => {
    const d = tmp();
    put(d, { 'src/a.ts': 'export const a = 1;\n' });
    const e = await engine([hero('one', d)]);
    const u = await e.agent(d);
    const id = await take(u);
    for (let i = 0; i < 5; i += 1) { await sent(u, id); await e.idle(); }
    expect(await refused(u, id)).toContain('уже 5 раз');
    const last = (await u.tool('get_task', { task: id })).text;
    expect(last).toContain('больше нельзя: попросите человека');
    expect(last).not.toContain('submit_task');
    await e.close();
    const next = await engine([], e.f, {}, e.dir);
    expect(await refused(await next.agent(d), id)).toContain('уже 5 раз');
    // Человека пределы не касаются.
    await next.api.checkQuest('hero-one', id, null, BY, false);
    await next.idle();
    expect((await next.task(id))!.agent).toMatchObject({ runs: 5 });
    expect((await next.task(id))!.agent!.sent).toBeUndefined();
  });
  it('двадцать за сутки на всех героев, вчерашние не в счёт', async () => {
    const [a, b] = [code(), code()];
    const now = Date.now();
    const many = (n: number, ago: number): RunRecord[] => Array.from({ length: n }, (_, i) => run({ id: `r${ago}-${i}`, reason: 'recheck', at: new Date(now - ago).toISOString(), agent: 'Codex' }));
    const e = await engine([hero('one', a, { runs: [run(), ...many(9, 3_600_000), ...many(30, 90_000_000)] }), hero('two', b, { runs: [run(), ...many(10, 7_200_000)] })]);
    const u = await e.agent(a);
    const id = await take(u);
    commit(a, { 'src/b.ts': '1' });
    await sent(u, id);
    await e.idle();
    commit(a, { 'src/c.ts': '1' });
    expect(await refused(u, id)).toContain('Предел — 20 проверок от агентов за сутки');
    await e.api.saveSettings({ agentsPerDay: 50 });
    await sent(u, id);
    await e.idle();
  });
  it('без предела сдач сколько угодно; самый большой предел виден и по одному герою: история его не обрезает', async () => {
    const d = code();
    const now = Date.now();
    const many = Array.from({ length: 130 }, (_, i) => run({ id: `r-${i}`, reason: 'recheck', at: new Date(now - 3_600_000).toISOString(), agent: 'Codex' }));
    const e = await engine([hero('one', d, { runs: [run(), ...many] })], undefined, { agentsPerDay: null });
    const u = await e.agent(d);
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    await sent(u, id);
    await e.idle();
    expect(e.saved().runs.map((r) => r.reason)).toContain('assess');
    await e.api.saveSettings({ agentsPerDay: 100 });
    commit(d, { 'src/c.ts': '1' });
    expect(await refused(u, id)).toContain('Предел — 100 проверок');
  });
  it('предел — только из списка: чужое число и испорченная запись его не меняют', async () => {
    const day = async (e: Test): Promise<unknown> => (await e.api.state()).settings.agentsPerDay;
    for (const bad of [undefined, '100', 0, 1_000, false]) expect(await day(await engine([], undefined, { agentsPerDay: bad }))).toBe(20);
    const e = await engine([], undefined, { agentsPerDay: null });
    expect(await day(e)).toBeNull();
    await e.api.saveSettings({ agentsPerDay: 7 as never });
    expect(await day(e)).toBeNull();
    await e.api.saveSettings({ agentsPerDay: 50 });
    await e.api.saveSettings({ agentsAll: true });
    expect(await day(e)).toBe(50);
    expect((JSON.parse(readFileSync(join(e.dir, 'settings.json'), 'utf8')) as { agentsPerDay: unknown }).agentsPerDay).toBe(50);
  });
  it('вторая сдача ждёт и у другого героя; героя оценивает человек — отказ', async () => {
    const [a, b] = [code(), code()];
    const e = await engine([hero('one', a), hero('two', b)]);
    const [u, v] = [await e.agent(a), await e.agent(b)];
    const [x, y] = [await take(u), await take(v)];
    commit(a, { 'src/b.ts': '1' });
    commit(b, { 'src/b.ts': '1' });
    const go = hold(e.f);
    await sent(u, x);
    await sent(v, y);
    expect((await e.api.state()).jobs).toHaveLength(1);
    go();
    await e.idle();
    commit(b, { 'src/b.ts': '2' });
    const free = hold(e.f);
    await e.api.assess('hero-two', ['ui'], BY, false);
    expect(await refused(v, y)).toContain('сейчас занят');
    free();
    await e.idle();
    expect((await e.task(x))!.agent!.runs).toBe(1);
  });
  it('человек остановил — снова запускает только он; закрыли программу — это не остановка', async () => {
    const { e, d, u } = await one();
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    const go = hold(e.f);
    await sent(u, id);
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    go();
    expect(await refused(u, id)).toContain('Человек остановил проверку');
    const told = (await u.tool('get_task', { task: id })).text;
    expect(told).toContain('Человек остановил проверку');
    expect(told).not.toContain('submit_task');
    await e.api.checkQuest('hero-one', id, null, BY, false);
    await e.idle();
    commit(d, { 'src/c.ts': '1' });
    hold(e.f);
    await sent(u, id);
    await e.close();
    const next = await engine([], fake(), {}, e.dir);
    expect(next.saved().tasks[0]!.agent).toMatchObject({ runs: 1 });
    expect((await (await next.agent(d)).tool('get_task', { task: id })).text).toContain('ProductRPG закрыли посреди проверки. Попытка не потрачена');
    expect(next.saved().tasks[0]!.stopped).toBeUndefined();
    await sent(await next.agent(d), id);
    await next.idle();
    expect((await next.task(id))!.state).toBe('done');
  });
  it('человек остановил свою проверку — агент её за него не запустит', async () => {
    const { e, d, u } = await one({ tasks: [quest('И8', 'sent')] });
    commit(d, { 'src/b.ts': '1' });
    hold(e.f);
    await e.api.checkQuest('hero-one', 'q-И8-sent', null, BY, false);
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    expect(await refused(u, 'q-И8-sent')).toContain('Человек остановил проверку');
    await e.api.startQuest('hero-one', 'q-И8-sent');
    commit(d, { 'src/c.ts': '1' });
    e.f.hold = null;
    await sent(u, 'q-И8-sent');
    await e.idle();
  });
  it('проверка сорвалась — те же изменения можно сдать ещё раз', async () => {
    const f = fake();
    const ask = f.ask.bind(f);
    f.ask = async () => { throw new Error('По адресу https://secret.example нет сервиса'); };
    const { e, d, u } = await one({}, f);
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    await sent(u, id);
    await e.idle();
    const said = (await u.tool('get_task', { task: id })).text;
    expect(said).toMatch(/сорвалась не из-за вашей работы: сбой в самой ProductRPG.*Попытка не потрачена.*Когда закончите, сдайте работу/);
    // Адрес подключения остаётся в окне.
    expect(said).not.toContain('secret.example');
    expect((await e.task(id))!.reason).toContain('secret.example');
    f.ask = ask;
    await sent(u, id);
    await e.idle();
    expect(await e.task(id)).toMatchObject({ state: 'done', agent: { runs: 1 } });
    // Сорвавшийся запуск тоже стоил денег: в суточном пределе он есть.
    expect(e.saved().runs.filter((r) => r.agent)).toHaveLength(2);
    expect((await e.task(id))!.agent!.faults).toBeUndefined();
  });
  it('модель дважды подряд ответила не по форме — попытки целы, причина названа, дальше решает человек, и перезапуск этого не отменяет', async () => {
    const f = fake();
    f.ask = async () => { throw new RunnerError('format', 'https://secret.example: в ответе испорчен JSON'); };
    const { e, d, u } = await one({}, f);
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    for (const n of [1, 2]) {
      await sent(u, id);
      await e.idle();
      expect(await e.task(id)).toMatchObject({ state: 'sent', fault: 'format', agent: { runs: 0, faults: n } });
      expect(e.saved().runs.filter((r) => r.agent)).toHaveLength(n);
    }
    const said = (await u.tool('get_task', { task: id })).text;
    expect(said).toContain('проверяющая модель дважды ответила не по форме. Попытка не потрачена');
    expect(said).toContain('выбрать другую модель');
    expect(said).not.toContain('secret.example');
    await e.close();
    const next = await engine([], fake(), {}, e.dir);
    const v = await next.agent(d);
    expect(await refused(v, id)).toContain('сорвалась 2 раза подряд');
    await next.api.checkQuest('hero-one', id, null, BY, false);
    await next.idle();
    expect(await next.task(id)).toMatchObject({ state: 'done', agent: { runs: 0 } });
    expect((await next.task(id))!.agent!.faults).toBeUndefined();
  });
  it('программу закрыли аварийно посреди проверки — запуск в сутках остался, попытка вернулась', async () => {
    const { e, d, u } = await one();
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    const go = hold(e.f);
    await sent(u, id);
    await expect.poll(() => e.f.asked).toBeGreaterThan(0);
    // Файл таким, каким его застал бы внезапный конец программы.
    const left = e.saved();
    expect(left.tasks[0]).toMatchObject({ state: 'checking', agent: { runs: 1 } });
    expect(left.runs.filter((r) => r.agent)).toMatchObject([{ agent: 'Claude Code', quest: { id }, end: { how: 'stopped' } }]);
    // В окне эту проверку показывает идущая работа, а не запись о ней.
    expect((await e.view()).runs.some((r) => r.agent)).toBe(false);
    const next = await engine([left]);
    expect((await next.view()).tasks[0]).toMatchObject({ state: 'sent', fault: 'closed', agent: { runs: 0 } });
    expect((await next.view()).runs.at(-1)).toMatchObject({ agent: 'Claude Code', end: { how: 'stopped', why: expect.stringContaining('прервалась') as string } });
    go();
    await e.idle();
    expect(e.saved().runs.filter((r) => r.agent)).toHaveLength(1);
  });
  it('человек проверил сам и не засчитал — с тем же кодом агент проверку не запустит', async () => {
    const { e, d, u } = await one({ tasks: [quest('И8', 'sent')] });
    commit(d, { 'src/b.ts': '1' });
    await e.api.checkQuest('hero-one', 'q-И8-sent', null, BY, false);
    await e.idle();
    expect(await refused(u, 'q-И8-sent')).toContain('С прошлой проверки в коде ничего не изменилось');
  });
  it('расчёт не достучался до сети — тот же код можно сдать ещё раз', async () => {
    const d = repo({ 'package.json': '{"name":"x","dependencies":{"left-pad":"1.3.0"}}', 'package-lock.json': '{"name":"x","lockfileVersion":3,"packages":{"":{"dependencies":{"left-pad":"1.3.0"}},"node_modules/left-pad":{"version":"1.3.0"}}}' });
    const e = await engine([hero('one', d, { answers: { Б2: answer('Б2', 'no', { judge: { by: 'program' } }) } })]);
    const u = await e.agent(d);
    const id = await take(u, 'Б2');
    commit(d, { 'src/b.ts': '1' });
    for (const n of [1, 2]) {
      await sent(u, id);
      await e.idle();
      expect(await e.task(id)).toMatchObject({ state: 'failed', agent: { runs: n } });
      expect((await e.view()).answers['Б2']).toMatchObject({ verdict: 'unknown', judge: { by: 'program' } });
    }
    expect(e.f.asked).toBe(0);
  });
  it('ключ в готовой сборке: git её не видит, но сдать можно и после пересборки', async () => {
    const d = repo({ 'src/a.ts': 'export const a = 1;\n', '.gitignore': 'dist/\n' });
    // Собираем по частям: целиком это нашла бы проверка на утечки.
    put(d, { 'dist/index.html': '<script src="a.js">', 'dist/assets/a.js': `const k = "${['ghp', 'q7Zx9Lm2Vt4Rk8Wn3Bc6Yd1Hs5Jf0PgTaUeX'].join('_')}";\n` });
    const e = await engine([hero('one', d, { answers: { Б1: answer('Б1', 'no', { judge: { by: 'program' } }) } })]);
    const u = await e.agent(d);
    const id = await take(u, 'Б1');
    await sent(u, id);
    await e.idle();
    expect(await e.task(id)).toMatchObject({ state: 'failed', reason: expect.stringContaining('сборке') as string });
    put(d, { 'dist/assets/a.js': 'const k = null;\n' });
    await sent(u, id);
    await e.idle();
    expect(await e.task(id)).toMatchObject({ state: 'done', agent: { runs: 2 } });
  });
  it('коммит того же самого — не новая работа', async () => {
    const { e, d, u } = await one();
    const id = await take(u);
    put(d, { 'src/b.ts': '1\n', 'src/a.ts': 'export const a = 2;\n' });
    await sent(u, id);
    await e.idle();
    g(d, 'add', '-A'); g(d, 'commit', '-qm', 'то же');
    expect(await refused(u, id)).toContain('С прошлой проверки в коде ничего не изменилось');
    g(d, 'commit', '-q', '--allow-empty', '-m', 'пусто');
    expect(await refused(u, id)).toContain('С прошлой проверки в коде ничего не изменилось');
    commit(d, { 'src/b.ts': '2\n' });
    await sent(u, id);
  });
  it('проверка ответила «неизвестно» — задание остаётся в списке, условия видны', async () => {
    const { u } = await one({ answers: { И8: answer('И8', 'unknown'), И2: answer('И2') }, tasks: [quest('И8', 'failed', { reason: 'Не хватило данных' }), quest('И3', 'sent', { lesson: { teacher: 'hero-x', check: 'И3' } })] });
    const list = (await u.tool('list_tasks')).text;
    expect(list).toContain('Ключ: И8. Уже в работе, номер q-И8-failed');
    expect(list).not.toContain('q-И3-sent');
    expect((await u.tool('get_task', { task: 'И8' })).text).toMatch(/Не хватило данных[\s\S]+Готово, когда/);
  });
  it('запуски агентов не вытесняют оценки', async () => {
    const many = Array.from({ length: 100 }, (_, i) => run({ id: `a${i}`, reason: 'recheck', at: AT, agent: 'Codex' }));
    const { e, d, u } = await one({ runs: [run({ id: 'first' }), ...many] });
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    await sent(u, id);
    await e.idle();
    const { runs } = e.saved();
    expect([runs.length, runs[0]!.id]).toEqual([101, 'first']);
  });
  it('испорченная отметка задание не теряет, но сдаёт его уже человек', async () => {
    const { u } = await one({ tasks: [quest('И8', 'sent', { agent: { name: 'x', runs: -1 } })] });
    expect(await refused(u, 'q-И8-sent')).toContain('только он');
  });
});

describe('где сделана работа', () => {
  it('рабочая копия внутри проекта: проверяем её, а не папку продукта', async () => {
    const { e, d, u } = await one();
    const w = join(d, '.claude/worktrees/fix');
    // Чужая незакоммиченная правка в папке продукта: новая копия от неё чистая.
    put(d, { 'src/a.ts': 'export const a = 1; // правлю\n' });
    const id = await take(u);
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    // Копию завели, а сделать ещё ничего не успели.
    const v = await e.agent(join(w, 'src'));
    expect(await refused(v, id)).toContain('В «копия fix» с начала задания ничего не изменилось');
    put(w, { 'src/b.ts': '1' });
    e.f.bad.delete('И8');
    await sent(v, id);
    await e.idle();
    expect((await e.task(id))!.state).toBe('done');
    expect((await e.view()).answers['И8']).toMatchObject({ verdict: 'yes', uncommitted: true, work: { path: w } });
  });
  it('чат в папке продукта, а правки в копии — просим назвать место; назвал — берём; неизвестное — отказ', async () => {
    const { e, d, u } = await one();
    const id = await take(u);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(w, { 'src/b.ts': '1' });
    const why = await refused(u, id);
    expect(why).toMatch(/Назовите в place.+«копия fix»/);
    expect(why).not.toContain(w);
    expect(await refused(u, id, { place: 'копия другая' })).toContain('Такого места');
    await sent(u, id, { place: '«копия fix»' });
    await e.idle();
    expect((await e.view()).answers['И8']!.work ?? { path: w }).toMatchObject({ path: w });
  });
  it('пустая копия от старого коммита — не работа, а папка продукта из-за неё не меняется', async () => {
    const d = repo({ 'src/a.ts': '1\n' });
    const old = commit(d, { 'src/a.ts': '2\n' }, 'c', '2026-12-02T10:00:00Z');
    const base = { 'src-one': commit(d, { 'src/a.ts': '3\n' }) };
    const e = await engine([hero('one', d, { answers: { И8: answer('И8', 'no', { base }) } })]);
    const u = await e.agent(d);
    const id = await take(u);
    const w = join(d, 'copies/fix');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w, old);
    expect(await refused(u, id)).toContain('ничего не изменилось');
    expect(await refused(u, id, { place: 'копия fix' })).toContain('ничего не изменилось');
    put(w, { 'src/b.ts': '1' });
    const why = await refused(u, id);
    expect(why).toMatch(/видны здесь: «копия fix»$/);
    await sent(u, id, { place: 'копия fix' });
  });
  it('агент без папки: одно место — берём его, несколько — спрашиваем', async () => {
    const d = code();
    const e = await engine([hero('one', d)], undefined, { agentsAll: true });
    const u = await e.agent(null);
    const id = await take(u);
    commit(d, { 'src/b.ts': '1' });
    g(d, 'worktree', 'add', '-q', '-b', 'side', join(tmp(), 'w'));
    expect(await refused(u, id)).toContain('Назовите в place');
    g(d, 'worktree', 'remove', '--force', g(d, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).at(-1)!.slice(9));
    await sent(u, id);
    await e.idle();
    rmSync(d, { recursive: true });
    expect(await refused(u, id)).toContain('Папки «one» на этом Mac сейчас нет');
  });
  it('герой — подпапка общего репозитория: в копии проверяем ту же подпапку', async () => {
    const r = repo({ 'apps/one/src/a.ts': 'export const a = 1;\n', 'apps/two/b.ts': 'b\n' });
    const e = await engine([hero('one', join(r, 'apps/one'))]);
    const w = join(tmp(), 'w');
    g(r, 'worktree', 'add', '-q', '-b', 'fix', w);
    const id = await take(await e.agent(join(r, 'apps/one')));
    put(w, { 'apps/one/src/b.ts': '1' });
    mkdirSync(join(w, 'apps/one/x'));
    e.f.bad.delete('И8');
    await sent(await e.agent(join(w, 'apps/one/x')), id);
    await e.idle();
    expect((await e.view()).answers['И8']!.evidence[0]).toMatchObject({ file: 'src/a.ts', status: 'verified' });
  });
});
