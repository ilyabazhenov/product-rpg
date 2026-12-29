import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { socketPath } from '../src/app/agents.ts';
import type { Hero, TaskView } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer } from '../src/core/types.ts';
import { RunnerError } from '../src/runners/types.ts';
import { workText } from '../src/ui/lines.ts';
import { BY, clean, closeAll, engine, fake, none, until, yes, type Fake, type Say } from './appWorld.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';
import { dropUsers, socketUser, type User } from './socketUser.ts';

const KIT = kitOf('app');
const AT = '2026-12-02T10:00:00.000Z';
/** Проверки без поиска исключений и без сборки: каждая — один вопрос. */
const IDS = KIT.checks.filter((c) => c.by === 'model' && !c.hunt && c.accepts?.join() === 'quote').slice(0, 7).map((c) => c.id);
afterEach(async () => { dropUsers(); await closeAll(); });

const answer = (id: string): Answer => ({ id, verdict: 'no', why: `Нет ${id}`, evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version });
const hero = (id: string, path: string): Partial<Hero> => ({
  version: 1, id: `hero-${id}`, name: id, about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: `src-${id}`, kind: 'folder', path, remote: null }], createdAt: AT, assessedAt: AT, readers: ['claude'],
  answers: Object.fromEntries(IDS.map((x) => [x, answer(x)])), runs: [{ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['ui'], input: 0, output: 0, usd: null }],
});
interface World { e: Awaited<ReturnType<typeof engine>>; f: Fake; d: string; u: User; go(): void; dir: string; task(id: string): Promise<TaskView>; snaps(): string[]; asked: { ids: string[]; text: string; head: string }[] }
/** Герой, агент в его папке и исполнитель, который ждёт отмашки. */
async function world(more: Partial<Hero>[] = [], own: (d: string) => Partial<Hero> = () => ({}), say: Say = yes): Promise<World> {
  const [dir, d] = [tmp(), repo({ 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': 'начало\n' })];
  put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, agents: true, agentsSubmit: true, last: BY }), ...Object.fromEntries([{ ...hero('one', d), ...own(d) }, ...more].map((h) => [`heroes/${h.id}.json`, JSON.stringify(h)])) });
  let open = (): void => undefined;
  const gate = new Promise<void>((r) => { open = r; });
  const f = fake(say, { wait: () => gate, hunt: clean });
  const asked: World['asked'] = [];
  const ask = f.ask.bind(f);
  f.ask = async (a) => {
    const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
    const r = await ask(a);
    // Читаем снимок под самый конец: к этому времени проект уже другой.
    asked.push({ ids, text: readFileSync(join(a.dir, 'src/a.ts'), 'utf8'), head: /коммит \w+|рабочая папка/.exec(a.prompt)?.[0] ?? '' });
    return r;
  };
  const e = await engine(f, dir);
  return {
    e, f, d, dir, asked, go: open, u: await socketUser(socketPath(dir), d), task: async (id) => (await e.api.state()).heroes.flatMap((h) => h.tasks).find((q) => q.id === id)!,
    snaps: () => (existsSync(join(dir, 'snapshots')) ? readdirSync(join(dir, 'snapshots')) : []),
  };
}
const take = async (u: User, task: string): Promise<string> => { const r = await u.tool('take_task', { task }); expect(r.bad, r.text).toBe(false); return /Номер задания: (q-[\w-]+)/.exec(r.text)![1]!; };
const submit = async (u: User, task: string): Promise<{ bad: boolean; text: string }> => u.tool('submit_task', { task });
const all = async (w: World, n: number): Promise<string[]> => { const out: string[] = []; for (const id of IDS.slice(0, n)) out.push(await take(w.u, id)); return out; };

describe('очередь сдач', () => {
  it('код снят при сдаче: испортили и закоммитили после — проверка видела прежний', async () => {
    const w = await world();
    const [id] = await all(w, 1);
    put(w.d, { 'src/a.ts': 'сделано\n' });
    const r = await submit(w.u, id!);
    expect(r.text).toContain('можно работать дальше');
    commit(w.d, { 'src/a.ts': 'сломано\n' });
    w.go();
    await w.e.idle();
    expect(w.asked.map((a) => a.text)).toEqual(['сделано\n']);
    const a = (await w.e.api.state()).heroes[0]!.answers[IDS[0]!]!;
    // Коммит, сделанный после сдачи, ответу не приписан.
    expect(a.work).toMatchObject({ dirty: true, head: g(w.d, 'rev-parse', 'HEAD~1').trim() });
    expect(w.snaps()).toEqual([]);
  });
  it('вторую приняли и проверили следом, каждую по своему снимку; ждущая видна агенту и человеку', async () => {
    const w = await world();
    const [a, b, c] = await all(w, 3) as [string, string, string];
    const hero = async () => (await w.e.api.state()).heroes.find((h) => h.tasks.some((q) => q.id === a))!;
    put(w.d, { 'src/a.ts': 'первое\n' });
    expect((await submit(w.u, a)).bad).toBe(false);
    put(w.d, { 'src/a.ts': 'второе\n' });
    expect((await submit(w.u, b)).text).toContain('В очереди она 1-я');
    put(w.d, { 'src/a.ts': 'третье\n' });
    expect((await submit(w.u, c)).text).toContain('В очереди она 2-я');
    expect((await submit(w.u, b)).text).toContain('уже проверяют');
    expect(await w.task(b)).toMatchObject({ state: 'checking', queued: 1, agent: { runs: 1 } });
    expect(workText(await hero(), await w.task(b))).toMatch(/^Claude Code сдал в \d\d:\d\d\. Проверим после текущей$/);
    expect(workText(await hero(), await w.task(a))).toMatch(/^Проверяем работу Claude Code\. Снимок сделан в \d\d:\d\d/);
    expect((await w.u.tool('get_task', { task: b })).text).toContain('Работа ждёт проверки, в очереди она 1-я');
    expect((await w.e.api.state()).jobs).toHaveLength(1);
    const wait = w.u.tool('get_task', { task: c, wait: true });
    w.go();
    // Ждали свою, а не первую закончившуюся.
    expect((await wait).text).toContain('Засчитано');
    await w.e.idle();
    expect(w.asked.map((x) => [x.ids[0], x.text])).toEqual([[IDS[0], 'первое\n'], [IDS[1], 'второе\n'], [IDS[2], 'третье\n']]);
    for (const id of [a, b, c]) expect(await w.task(id) ?? { state: 'done' }).toMatchObject({ state: 'done' });
    expect(w.snaps()).toEqual([]);
  });
  it('больше пяти не берём; ждущие входят в суточный предел', async () => {
    const w = await world();
    const ids = await all(w, 6);
    put(w.d, { 'src/a.ts': 'сделано\n' });
    for (const id of ids.slice(0, 5)) expect((await submit(w.u, id)).bad).toBe(false);
    expect(await submit(w.u, ids[5]!)).toMatchObject({ bad: true, text: expect.stringContaining('ждёт уже 5 работ') as string });
    expect((await w.task(ids[5]!)).agent!.runs).toBe(0);
    expect(w.snaps()).toHaveLength(5);
    w.go();
    await w.e.idle();
    expect(w.snaps()).toEqual([]);
  });
  it('человек снял с очереди: попытка цела, сдаёт дальше он', async () => {
    const w = await world();
    const [a, b] = await all(w, 2) as [string, string];
    put(w.d, { 'src/a.ts': 'сделано\n' });
    await submit(w.u, a);
    await submit(w.u, b);
    await expect(w.e.api.dropQuest('hero-one', b)).rejects.toThrow('снимите работу из очереди');
    await w.e.api.unqueueQuest('hero-one', b);
    expect(await w.task(b)).toMatchObject({ state: 'sent', stopped: true, agent: { runs: 0 }, reason: 'Вы сняли работу из очереди' });
    expect((await submit(w.u, b)).text).toContain('Человек остановил');
    w.go();
    await w.e.idle();
    expect(w.asked).toHaveLength(1);
    expect(w.snaps()).toEqual([]);
  });
  it('человек начал оценку — его герой из очереди уходит, попытки целы, оценка идёт сразу', async () => {
    const other = repo({ 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': 'другое\n' });
    const w = await world([hero('two', other)]);
    const v = await socketUser(socketPath(w.dir), other);
    const [a] = await all(w, 1) as [string];
    const b = await take(v, IDS[1]!);
    put(w.d, { 'src/a.ts': 'сделано\n' });
    put(other, { 'src/a.ts': 'сделано\n' });
    await submit(w.u, a);
    await submit(v, b);
    await w.e.api.assess('hero-two', ['arc'], BY, false);
    expect((await w.e.api.state()).jobs.map((j) => j.kind).sort()).toEqual(['assess', 'recheck']);
    expect(await w.task(b)).toMatchObject({ state: 'sent', fault: 'unqueued', agent: { runs: 0 } });
    expect((await v.tool('get_task', { task: b })).text).toContain('сняли из очереди, до проверки не дошло. Попытка не потрачена');
    w.go();
    await w.e.idle();
    expect(w.snaps()).toEqual([]);
  });
  it('разрешение забрали, героя сменили или удалили — ждущее не проверяем', async () => {
    const other = repo({ 'src/sum.ts': 'export const sum = 1;\n' });
    for (const [how, act] of [
      ['разрешение', (w: World) => w.e.api.saveSettings({ agentsSubmit: false })],
      ['герой', (w: World) => w.e.api.removeHero('hero-two')],
      ['ступень', (w: World) => w.e.api.updateHero('hero-two', { stage: 'me' })],
    ] as const) {
      const w = await world([hero('two', other)]);
      const v = await socketUser(socketPath(w.dir), other);
      const [a] = await all(w, 1) as [string];
      const b = await take(v, IDS[1]!);
      put(w.d, { 'src/a.ts': 'сделано\n' });
      put(other, { [`src/${how}.ts`]: '1\n' });
      await submit(w.u, a);
      expect((await submit(v, b)).bad, how).toBe(false);
      await act(w);
      w.go();
      await w.e.idle();
      expect(w.asked.flatMap((x) => x.ids), how).toEqual([IDS[0]]);
      expect(w.snaps(), how).toEqual([]);
      await closeAll();
      dropUsers();
    }
  });
  it('кончился лимит — ждущие вернулись, а не сгорели по одной: запуск один, попытки целы', async () => {
    const w = await world();
    const ids = await all(w, 3);
    const ask = w.f.ask.bind(w.f);
    w.f.ask = async (a) => { await ask(a); throw new RunnerError('limit', 'Лимит исчерпан'); };
    put(w.d, { 'src/a.ts': 'сделано\n' });
    for (const id of ids) await submit(w.u, id);
    w.go();
    await w.e.idle();
    for (const id of ids) expect(await w.task(id)).toMatchObject({ state: 'sent', fault: 'limit', agent: { runs: 0 } });
    expect((await w.e.api.state()).heroes[0]!.runs.filter((r) => r.agent)).toHaveLength(1);
    expect((await w.u.tool('get_task', { task: ids[2]! })).text).toContain('кончился лимит');
    expect(w.snaps()).toEqual([]);
  });
  it('сервис отклонил настройку одной проверки — остальных ждущих это не касается', async () => {
    const w = await world();
    const ids = await all(w, 2);
    const ask = w.f.ask.bind(w.f);
    let n = 0;
    w.f.ask = async (a) => { const r = await ask(a); if (++n === 1) throw new RunnerError('setup', 'Проект не помещается'); return r; };
    put(w.d, { 'src/a.ts': 'сделано\n' });
    for (const id of ids) await submit(w.u, id);
    w.go();
    await w.e.idle();
    expect(await w.task(ids[0]!)).toMatchObject({ state: 'sent', fault: 'setup', agent: { runs: 0 } });
    expect((await w.task(ids[1]!)).state).toBe('done');
  });
  it('второе мнение ответило без доказательства — это наш сбой, попытка цела', async () => {
    const w = await world([], (d) => ({ answers: { [IDS[0]!]: { ...answer(IDS[0]!), base: { 'src-one': g(d, 'rev-parse', 'HEAD') } } } }), (id, n) => (n === 1 ? yes(id) : { ...yes(id), evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'такой строки нет' }] }));
    const [a] = await all(w, 1) as [string];
    put(w.d, { 'src/a.ts': 'сделано\n' });
    await submit(w.u, a);
    w.go();
    await w.e.idle();
    expect(await w.task(a)).toMatchObject({ state: 'sent', fault: 'failed', agent: { runs: 0 } });
  });
  it('задание открыли ещё раз — работа в новой рабочей копии не теряется', async () => {
    const w = await world();
    const [a] = await all(w, 1) as [string];
    const copy = join(tmp(), 'copy');
    // Время коммита git хранит целыми секундами.
    await new Promise((r) => setTimeout(r, 1_100));
    g(w.d, 'worktree', 'add', '-q', '-b', 'job', copy);
    commit(copy, { 'src/a.ts': 'сделано\n' });
    await new Promise((r) => setTimeout(r, 1_100));
    await w.e.api.startQuest('hero-one', a);
    await w.e.api.refreshHeroes();
    expect((await w.task(a)).works!.map((x) => x.label)).toEqual(['копия job']);
    const r = await w.u.tool('submit_task', { task: a, place: 'копия job' });
    expect(r.bad, r.text).toBe(false);
    w.go();
    await w.e.idle();
    expect((await w.task(a)).state).toBe('done');
  });
  it('закоммитили сразу после сдачи — что было изменено, программа помнит, и опасность перепроверяет', async () => {
    const [NOTE, TRASH, ID] = ['removeNote(id);', 'clearTrash();', 'И12'];
    const [dir, d] = [tmp(), repo({ 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': `// заметки\n${NOTE}\n// корзина\n${TRASH}\n`, 'src/guard.ts': 'export const backup = true;\n' })];
    // Опасным это место не сочли из-за копии в другом файле, а правка её убирает.
    const safe = { what: 'Удаление заметки', harm: false, file: 'src/a.ts', line: 2, quote: NOTE, recheck: { harm: false, why: 'Есть копия', file: 'src/guard.ts' } };
    const a: Answer = { ...answer(ID), verdict: 'almost', base: { 'src-one': g(d, 'rev-parse', 'HEAD') }, probe: { outcome: 'found', was: 'yes', places: [], flaws: [safe, { what: 'Очистка корзины', harm: false, file: 'src/a.ts', line: 4, quote: TRASH }] } };
    put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, agents: true, agentsSubmit: true, last: BY }), 'heroes/hero-one.json': JSON.stringify({ ...hero('one', d), answers: { [ID]: a } }) });
    let open = (): void => undefined;
    const gate = new Promise<void>((r) => { open = r; });
    const f = fake(yes, { wait: () => gate, hunt: () => ({ outcome: 'нашёл', flaws: [{ what: safe.what, harm: 'опасно', file: safe.file, line: 2, quote: NOTE }], fixed: [{ n: 2, file: 'src/a.ts', line: null, quote: 'if (await sure()) emptyTrash();' }] }) });
    const e = await engine(f, dir);
    const u = await socketUser(socketPath(dir), d);
    const id = await take(u, ID);
    put(d, { 'src/guard.ts': 'export const nothing = 1;\n', 'src/a.ts': `// заметки\n${NOTE}\n// корзина\nif (await sure()) emptyTrash();\n` });
    expect((await submit(u, id)).bad).toBe(false);
    commit(d, {}, 'сделано');
    open();
    await e.idle();
    expect(f.rechecks).toHaveLength(1);
    expect((await e.api.state()).heroes[0]!.answers[ID]!.verdict).toBe('no');
  });
  it('согласие было только на код, а продукт связан с GitHub, — сдачу не принимаем, пока человек не согласится', async () => {
    const w = await world([], (d) => ({ sources: [{ id: 'src-one', kind: 'folder', path: d, remote: 'me/one' }] }));
    const [a] = await all(w, 1) as [string];
    put(w.d, { 'src/a.ts': 'сделано\n' });
    expect(await submit(w.u, a)).toMatchObject({ bad: true, text: expect.stringContaining('не разрешил') as string });
    w.go();
    expect(w.asked).toEqual([]);
  });
  it('источники сменили, пока код снимался, — сдачу не принимаем', async () => {
    const w = await world([], (d) => ({ githubReaders: ['claude'], sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }, { id: 'src-two', kind: 'repo', repo: 'me/two', branch: 'dev', closed: false, sizeKb: 1, fetchedAt: null }] }));
    const [a] = await all(w, 1) as [string];
    put(w.d, { 'src/a.ts': 'сделано\n' });
    const sent = submit(w.u, a);
    // Снимок уже начат, а в очередь работа ещё не встала.
    await until(async () => w.snaps().length > 0);
    await w.e.api.setBranch('hero-one', 'src-two', '');
    expect(await sent).toMatchObject({ bad: true, text: expect.stringContaining('Задание изменилось') as string });
    w.go();
    await w.e.idle();
    expect((await w.task(a)).agent!.runs).toBe(0);
    expect(w.asked).toEqual([]);
    expect(w.snaps()).toEqual([]);
  });
  it('закрыли программу — ждущие вернулись в работу, попытки целы', async () => {
    const w = await world();
    const [a, b] = await all(w, 2) as [string, string];
    put(w.d, { 'src/a.ts': 'сделано\n' });
    await submit(w.u, a);
    await submit(w.u, b);
    // Модель отвечает уже после остановки: иначе первая работа успевала бы засчитаться.
    await until(async () => w.f.asks.length > 0);
    w.f.asks[0]!.a.signal!.addEventListener('abort', w.go);
    await w.e.close();
    const h = JSON.parse(readFileSync(join(w.dir, 'heroes/hero-one.json'), 'utf8')) as Hero;
    expect(h.tasks.map((q) => [q.state, q.agent!.runs])).toEqual([['sent', 0], ['sent', 0]]);
    // До второй работы не дошло.
    expect(w.f.asks).toHaveLength(1);
  });
});
