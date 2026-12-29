import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { socketPath } from '../src/app/agents.ts';
import { batchNow } from '../src/app/batch.ts';
import type { Ctx } from '../src/app/context.ts';
import { recentRuns } from '../src/app/runs.ts';
import type { Hero, HeroView, Quest, RunRecord, TaskView } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer } from '../src/core/types.ts';
import { RunnerError } from '../src/runners/types.ts';
import { workText } from '../src/ui/lines.ts';
import { BY, clean, closeAll, engine, fake, no, until, yes, type Fake, type Say } from './appWorld.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';
import { dropUsers, socketUser } from './socketUser.ts';

const KIT = kitOf('app');
const AT = '2026-12-02T10:00:00.000Z';
/** Проверки без поиска исключений и без сборки: каждая — один вопрос. */
const IDS = KIT.checks.filter((c) => c.by === 'model' && !c.hunt && c.accepts?.join() === 'quote').slice(0, 7).map((c) => c.id);
const ONE = 'hero-one';
afterEach(async () => { dropUsers(); await closeAll(); });

const answer = (id: string): Answer => ({ id, verdict: 'no', why: `Нет ${id}`, evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version });
const task = (id: string, d: string, more: Partial<Quest> = {}): Quest => ({ id: `q-${id}`, plan: { key: id, checks: [id], title: `Задание ${id}`, why: '', wound: false, gains: [] }, text: 'Текст', state: 'sent', openedAt: AT, begunAt: AT, base: { [d]: { head: g(d, 'rev-parse', 'HEAD').trim(), print: '' } }, ...more });
const hero = (id: string, path: string, more: Partial<Hero> = {}): Partial<Hero> => ({
  version: 1, id: `hero-${id}`, name: id, about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: `src-${id}`, kind: 'folder', path, remote: null }], createdAt: AT, assessedAt: AT, readers: ['claude'],
  answers: Object.fromEntries(IDS.map((x) => [x, answer(x)])), runs: [{ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['ui'], input: 0, output: 0, usd: null }], ...more,
});
interface World { e: Awaited<ReturnType<typeof engine>>; f: Fake; d: string; dir: string; go(): void; asked: { ids: string[]; text: string; dir: string; facts: string[] }[]; view(): Promise<HeroView>; task(id: string): Promise<TaskView>; snaps(): string[]; run(ids: readonly string[], more?: { by?: typeof BY; agreed?: boolean; place?: string }): Promise<void>; file(): Hero }
/** Герой с заданиями в работе, папка уже изменена, а исполнитель ждёт отмашки. */
async function world(n = 4, more: (d: string) => Partial<Hero> = () => ({}), say: Say = yes, settings: object = {}): Promise<World> {
  const [dir, d] = [tmp(), repo({ 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': 'начало\n' })];
  put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, agents: true, agentsSubmit: false, last: BY, ...settings }), [`heroes/${ONE}.json`]: JSON.stringify(hero('one', d, { tasks: IDS.slice(0, n).map((x) => task(x, d)), ...more(d) })) });
  put(d, { 'src/a.ts': 'сделано\n' });
  let open = (): void => undefined;
  const gate = new Promise<void>((r) => { open = r; });
  const f = fake(say, { wait: () => gate, hunt: clean });
  const asked: World['asked'] = [];
  const ask = f.ask.bind(f);
  f.ask = async (a) => {
    const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
    const r = await ask(a);
    asked.push({ ids, text: readFileSync(join(a.dir, 'src/a.ts'), 'utf8'), dir: a.dir, facts: readdirSync(a.dir) });
    return r;
  };
  const e = await engine(f, dir);
  const view = async (): Promise<HeroView> => (await e.api.state()).heroes.find((h) => h.id === ONE)!;
  return {
    e, f, d, dir, asked, go: open, view, task: async (id) => (await view()).tasks.find((q) => q.id === `q-${id}`)!, snaps: () => (existsSync(join(dir, 'snapshots')) ? readdirSync(join(dir, 'snapshots')) : []),
    run: (ids, o = {}) => e.api.checkAll(ONE, ids.map((x) => `q-${x}`), o.place ?? d, o.by ?? BY, o.agreed ?? false),
    file: () => JSON.parse(readFileSync(join(dir, `heroes/${ONE}.json`), 'utf8')) as Hero,
  };
}
const why = async (w: World, path: string | null = null): Promise<Record<string, string>> => Object.fromEntries((await w.e.api.batchOf(ONE, path)).apart.map((x) => [x.quest.slice(2), x.why]));

describe('общая проверка', () => {
  it('идёт по одному заданию, по коду на минуту нажатия, даже если правки откатили; снимки убраны', async () => {
    const w = await world();
    await w.run(IDS.slice(0, 4));
    g(w.d, 'checkout', '-q', '--', '.');
    expect((await w.e.api.state()).jobs).toHaveLength(1);
    expect((await w.view()).batch).toMatchObject({ live: true, left: IDS.slice(0, 4).map((x) => `q-${x}`) });
    expect(await w.task(IDS[2]!)).toMatchObject({ state: 'checking', queued: 2, shotAt: expect.any(String) as string });
    w.go();
    await w.e.idle();
    expect(w.asked.map((a) => [a.ids[0], a.text])).toEqual(IDS.slice(0, 4).map((x) => [x, 'сделано\n']));
    // У каждой своя копия: факты соседней проверки в неё не попадают.
    expect(new Set(w.asked.map((a) => a.dir)).size).toBe(4);
    expect((await w.view()).batch).toMatchObject({ live: false, left: [], accepted: 4, refused: 0, failed: 0 });
    expect(w.snaps()).toEqual([]);
    await w.e.api.forgetBatch(ONE);
    expect((await w.view()).batch).toBeUndefined();
  });
  it('итог считает засчитанные, не засчитанные и сорвавшиеся отдельно; сбой одной не отменяет остальные', async () => {
    const w = await world(3, undefined, (id, n) => (id === IDS[1] ? no(id) : yes(id)) && (id === IDS[1] ? no(id) : { ...yes(id), n }));
    const ask = w.f.ask.bind(w.f);
    let n = 0;
    w.f.ask = async (a) => { const r = await ask(a); if (++n === 1) throw new RunnerError('setup', 'Проект не помещается'); return r; };
    await w.run(IDS.slice(0, 3));
    w.go();
    await w.e.idle();
    expect((await w.view()).batch).toMatchObject({ left: [], accepted: 1, refused: 1, failed: 1 });
    // Код с тех пор не менялся: не засчитанное второй раз само не войдёт, а сорвавшееся войдёт.
    expect(await w.e.api.batchOf(ONE, null)).toMatchObject({ ready: [`q-${IDS[0]!}`], apart: [{ quest: `q-${IDS[1]!}`, why: 'same' }] });
  });
  it('смена настроек её не трогает, а место у агентов она не занимает', async () => {
    const w = await world(6);
    await w.run(IDS.slice(0, 6));
    await w.e.api.saveSettings({ updates: false });
    expect((await w.view()).batch!.left).toHaveLength(6);
    await w.e.api.saveSettings({ agentsSubmit: true });
    const u = await socketUser(socketPath(w.dir), w.d);
    const id = /Номер задания: (q-[\w-]+)/.exec((await u.tool('take_task', { task: IDS[6]! })).text)![1]!;
    put(w.d, { 'src/a.ts': 'агент\n' });
    const r = await u.tool('submit_task', { task: id });
    expect(r.bad, r.text).toBe(false);
    // Остановить всё — только своё.
    await w.e.api.stopAll(ONE);
    w.go();
    await w.e.idle();
    expect(w.asked.at(-1)).toMatchObject({ ids: [IDS[6]], text: 'агент\n' });
    expect((await w.view()).runs.filter((x) => x.agent)).toHaveLength(1);
    expect((await w.view()).batch).toBeUndefined();
    expect(w.snaps()).toEqual([]);
  });
  it('«Остановить все»: следующая не начинается, задания вернулись в работу', async () => {
    const w = await world(3);
    await w.run(IDS.slice(0, 3));
    await until(async () => w.f.asks.length > 0);
    await w.e.api.stopAll(ONE);
    w.go();
    await w.e.idle();
    expect(w.f.asks).toHaveLength(1);
    expect((await w.view()).tasks.map((q) => q.state)).toEqual(['sent', 'sent', 'sent']);
    expect((await w.view()).batch).toBeUndefined();
    expect(w.snaps()).toEqual([]);
  });
  it('снял одно — остальные идут, и в итог оно не входит', async () => {
    const w = await world(3);
    await w.run(IDS.slice(0, 3));
    await w.e.api.unqueueQuest(ONE, `q-${IDS[1]!}`);
    w.go();
    await w.e.idle();
    expect(w.asked.map((a) => a.ids[0])).toEqual([IDS[0], IDS[2]]);
    expect((await w.view()).batch).toMatchObject({ left: [], accepted: 2, failed: 0 });
  });
  it('раньше сдавал агент — теперь это проверка человека: ни в строке, ни в журнале агента нет', async () => {
    const w = await world(2, (d) => ({ tasks: IDS.slice(0, 2).map((x) => task(x, d, { agent: { name: 'Claude Code', runs: 2, sent: true, sentAt: AT } })) }));
    await w.run(IDS.slice(0, 2));
    const h = await w.view();
    for (const x of IDS.slice(0, 2)) expect(workText(h, await w.task(x))).not.toContain('Claude Code');
    w.go();
    await w.e.idle();
    expect((await w.view()).runs.filter((r) => r.reason === 'recheck').map((r) => r.agent)).toEqual([undefined, undefined]);
  });
  it('кончился лимит — запуск один, остальные вернулись; другая модель заменяет прежнюю', async () => {
    const w = await world(3);
    const ask = w.f.ask.bind(w.f);
    w.f.ask = async (a) => { await ask(a); throw new RunnerError('limit', 'Лимит исчерпан'); };
    await w.run(IDS.slice(0, 3), { by: { ...BY, model: 'sonnet' } });
    expect((await w.e.api.state()).jobs[0]!.by).toMatchObject({ model: 'sonnet' });
    w.go();
    await w.e.idle();
    expect((await w.view()).runs.filter((r) => r.reason === 'recheck')).toHaveLength(1);
    expect((await w.view()).tasks.map((q) => q.state)).toEqual(['sent', 'sent', 'sent']);
    expect((await w.view()).batch).toMatchObject({ left: [], accepted: 0, failed: 3 });
  });
});

describe('что войдёт в общую проверку', () => {
  it('у каждого, кто не вошёл, своя причина', async () => {
    const release = KIT.checks.find((c) => c.id === 'Р2')!.id;
    const w = await world(1, (d) => ({
      unreleased: true, release: { seen: false, repos: [] }, answers: { ...Object.fromEntries(IDS.map((x) => [x, answer(x)])), [release]: answer(release), Н10: answer('Н10') },
      tasks: [task(IDS[0]!, d), { ...task('К6', d), attackId: 'a1' }, task('Н10', d), task(release, d), task(IDS[1]!, d, { base: { [d]: { head: g(d, 'rev-parse', 'HEAD').trim(), print: null } }, openedAt: null })],
    }));
    await w.e.api.refreshHeroes();
    const { ready } = await w.e.api.batchOf(ONE, null);
    expect(await why(w)).not.toHaveProperty(IDS[0]!);
    expect(ready).toEqual([`q-${IDS[0]!}`]);
    expect(await why(w)).toMatchObject({ К6: 'tests', Н10: 'word', [release]: 'release', [IDS[1]!]: 'none' });
    await w.run([IDS[0]!]);
    expect(await why(w)).toMatchObject({ [IDS[0]!]: 'checking' });
    w.go();
    await w.e.idle();
  });
  it('мест несколько: берём одно на всех, остальным говорим, что работа в другом', async () => {
    const w = await world(2);
    const copy = `${w.d}-copy`;
    g(w.d, 'checkout', '-q', '--', '.');
    g(w.d, 'worktree', 'add', '-q', '-b', 'fix', copy);
    commit(copy, { 'src/a.ts': 'в копии\n' });
    await w.e.api.refreshHeroes();
    const v = await w.e.api.batchOf(ONE, null);
    expect(v.places.map((p) => p.path)).toEqual([copy]);
    // Места, которого программа не находила, не возьмёт.
    await expect(w.run(IDS.slice(0, 2), { place: '/etc' })).rejects.toThrow();
    await w.run(IDS.slice(0, 2), { place: copy });
    w.go();
    await w.e.idle();
    expect(w.asked.map((a) => a.text)).toEqual(['в копии\n', 'в копии\n']);
  });
});

it('в папке проверять нечего, а в копии есть — место выбрано сразу верно', async () => {
  const w = await world(2, undefined, no);
  await w.run(IDS.slice(0, 2));
  w.go();
  await w.e.idle();
  const copy = `${w.d}-copy`;
  g(w.d, 'worktree', 'add', '-q', '-b', 'fix', copy);
  commit(copy, { 'src/a.ts': 'в копии\n' });
  await w.e.api.refreshHeroes();
  expect(await w.e.api.batchOf(ONE, null)).toMatchObject({ place: copy, ready: IDS.slice(0, 2).map((x) => `q-${x}`) });
  expect((await w.e.api.batchOf(ONE, w.d)).ready).toEqual([]);
});

describe('что останавливает запуск', () => {
  const quiet = async (w: World): Promise<void> => {
    w.go();
    await w.e.idle();
    expect(w.f.asks).toHaveLength(0);
    expect((await w.view()).tasks.every((q) => q.state === 'sent')).toBe(true);
    expect((await w.view()).batch).toBeUndefined();
    expect(w.snaps()).toEqual([]);
  };
  it('нет согласия; чужое задание; пустой список; незнакомая модель', async () => {
    const w = await world(2, () => ({ readers: [] }));
    await expect(w.run(IDS.slice(0, 2))).rejects.toThrow('согласие');
    await expect(w.run([IDS[0]!, 'чужое'], { agreed: true })).rejects.toThrow('изменились');
    await expect(w.run([], { agreed: true })).rejects.toThrow('Проверять нечего');
    await expect(w.run([IDS[0]!], { agreed: true, by: { ...BY, runner: 'api-нет' as 'claude' } })).rejects.toThrow();
    await quiet(w);
  });
  it('пока снимали код, задание убрали; нажали дважды — очередь одна', async () => {
    const w = await world(3);
    const said = (p: Promise<void>): Promise<string> => p.then(() => 'прошла', () => 'отказ');
    expect((await Promise.all([said(w.run(IDS.slice(0, 2))), said(w.run(IDS.slice(0, 2)))])).sort()).toEqual(['отказ', 'прошла']);
    expect((await w.view()).batch!.left).toHaveLength(2);
    await w.e.api.stopAll(ONE);
    w.go();
    await w.e.idle();
    const late = w.run([IDS[2]!]).then(() => 'прошла', (e: unknown) => String(e));
    await w.e.api.dropQuest(ONE, `q-${IDS[2]!}`);
    expect(await late).not.toBe('прошла');
    expect(w.snaps()).toEqual([]);
  });
  it('сменили источники, пока снимали код, — ничего не запущено', async () => {
    const w = await world(2);
    const said = w.run(IDS.slice(0, 2)).then(() => 'прошла', () => 'отказ');
    await w.e.api.addSource(ONE, { id: 'x', kind: 'folder', path: repo({ 'src/b.ts': '1\n' }), remote: null });
    expect(await said).toBe('отказ');
    await quiet(w);
  });
  it('диск отказал при снимке — в очереди пусто', async () => {
    const w = await world(2);
    mkdirSync(join(w.dir, 'snapshots'), { recursive: true });
    chmodSync(join(w.dir, 'snapshots'), 0o500);
    await expect(w.run(IDS.slice(0, 2))).rejects.toThrow();
    chmodSync(join(w.dir, 'snapshots'), 0o700);
    await quiet(w);
  });
  it('агент запустить её не может', async () => {
    const w = await world(2, undefined, yes, { agentsSubmit: true });
    const u = await socketUser(socketPath(w.dir), w.d);
    for (const name of ['checkAll', 'check_all', 'resumeBatch']) expect((await u.tool(name)).text).toContain('"error"');
    await quiet(w);
  });
});

describe('прерванная общая проверка', () => {
  /** Закрыли программу на втором задании из четырёх. */
  const cut = async (more?: (d: string) => Partial<Hero>): Promise<World> => {
    const w = await world(4, more);
    let n = 0;
    const ask = w.f.ask.bind(w.f);
    const held = new Promise<void>((r) => { w.f.ask = async (a) => { n += 1; if (n === 2) { r(); await new Promise<void>((ok) => { a.signal!.addEventListener('abort', () => ok()); }); } return ask(a); }; });
    await w.run(IDS.slice(0, 4));
    w.go();
    await held;
    await w.e.close();
    return w;
  };
  const again = async (w: World): Promise<World> => { const f = fake(yes, { hunt: clean }); const e = await engine(f, w.dir); return { ...w, e, f, view: async () => (await e.api.state()).heroes.find((h) => h.id === ONE)! }; };
  it('сама не продолжается; «Продолжить» доделывает три, засчитанное не повторяет', async () => {
    const w = await again(await cut());
    expect((await w.view()).batch).toMatchObject({ live: false, left: IDS.slice(1, 4).map((x) => `q-${x}`), accepted: 1 });
    await w.e.idle();
    expect(w.f.asks).toHaveLength(0);
    await w.e.api.resumeBatch(ONE);
    await w.e.idle();
    expect(w.f.asks.map((a) => a.ids[0])).toEqual(IDS.slice(1, 4));
    expect((await w.view()).batch).toMatchObject({ left: [], accepted: 4, failed: 0 });
  });
  it('согласие забрали или работу убрали — отказ словами; «Не нужно» убирает', async () => {
    const was = await cut();
    writeFileSync(join(was.dir, `heroes/${ONE}.json`), JSON.stringify({ ...was.file(), readers: [] }));
    const w = await again(was);
    await expect(w.e.api.resumeBatch(ONE)).rejects.toThrow('согласие');
    expect((await w.view()).batch!.left).toHaveLength(3);
    // Диск отключили: вернётся — можно продолжить.
    renameSync(w.d, `${w.d}-away`);
    await expect(w.e.api.resumeBatch(ONE)).rejects.toThrow('больше нет');
    renameSync(`${w.d}-away`, w.d);
    expect((await w.view()).batch!.left).toHaveLength(3);
    g(w.d, 'checkout', '-q', '--', '.');
    await expect(w.e.api.resumeBatch(ONE)).rejects.toThrow('Проверять нечего');
    await w.e.api.forgetBatch(ONE);
    expect((await w.view()).batch).toBeUndefined();
    await expect(w.e.api.resumeBatch(ONE)).rejects.toThrow('Продолжать нечего');
    expect(w.f.asks).toHaveLength(0);
  });
  it('оставшиеся проверили по одному или убрали — остаток это видит', async () => {
    const w = await again(await cut());
    await w.e.api.refreshHeroes();
    await w.e.api.checkQuest(ONE, `q-${IDS[1]!}`, w.d, BY, false);
    await w.e.idle();
    expect((await w.view()).batch).toMatchObject({ accepted: 2, left: [`q-${IDS[2]!}`, `q-${IDS[3]!}`] });
    await w.e.api.dropQuest(ONE, `q-${IDS[2]!}`);
    expect((await w.view()).batch!.left).toEqual([`q-${IDS[3]!}`]);
    await w.e.api.bringBackQuest(ONE, `q-${IDS[2]!}`);
    await w.e.api.resumeBatch(ONE);
    await w.e.idle();
    expect((await w.view()).batch).toMatchObject({ accepted: 4, left: [], failed: 0 });
  });
  it('ответ уже записан, а проверка ещё убирает за собой — задание в остатке, итог показывать рано', () => {
    const h = { id: ONE, tasks: [{ id: 'q-a', state: 'done' }], batch: { by: BY, work: '/p', left: ['q-a'], accepted: 1, refused: 0, failed: 0 } } as unknown as Hero;
    const now = (jobs: object[]) => batchNow({ jobs: new Map(jobs.map((j, i) => [String(i), j])), queue: [] } as unknown as Ctx, h);
    expect(now([{ view: { heroId: ONE, quest: 'q-a', kind: 'recheck' } }])!.left).toEqual(['q-a']);
    expect(now([])!.left).toEqual([]);
  });
  it('одно из оставшихся теперь ждёт ответа человека — «Продолжить» называет его непроверенным', async () => {
    const was = await cut();
    const h = was.file();
    writeFileSync(join(was.dir, `heroes/${ONE}.json`), JSON.stringify({ ...h, objections: [{ check: IDS[3]!, version: KIT.get(IDS[3]!)!.version, flaw: null, kind: 'checked', why: 'Нужен человек', at: AT, agent: 'Claude Code' }] }));
    const w = await again(was);
    await w.e.api.resumeBatch(ONE);
    await w.e.idle();
    expect((await w.view()).batch).toMatchObject({ left: [], accepted: 3, failed: 1 });
  });
  it('героя удалили посреди проверки и вернули — осталось всё, до чего не дошло', async () => {
    const w = await world(4);
    await w.run(IDS.slice(0, 4));
    await until(async () => w.f.asks.length > 0);
    await w.e.api.removeHero(ONE);
    w.go();
    await w.e.idle();
    await w.e.api.restoreHero(ONE);
    await w.e.idle();
    expect(w.f.asks).toHaveLength(1);
    expect((await w.view()).batch).toMatchObject({ live: false, failed: 0, left: IDS.slice(0, 4).map((x) => `q-${x}`) });
    expect(w.snaps()).toEqual([]);
  });
  it('героя удалили и вернули — сама ничего не запускает; испорченная запись героя не ломает', async () => {
    const was = await cut();
    const w = await again(was);
    await w.e.api.removeHero(ONE);
    await w.e.api.restoreHero(ONE);
    await w.e.idle();
    expect(w.f.asks).toHaveLength(0);
    expect((await w.view()).batch).toMatchObject({ live: false });
    await w.e.close();
    for (const batch of ['мусор', { by: BY, work: 1, left: [], accepted: 0, refused: 0, failed: 0 }, { by: 'x', work: w.d, left: ['a'], accepted: 0, refused: 0, failed: 0 }, { by: BY, work: w.d, left: ['a'], accepted: -1, refused: 0, failed: 0 }]) {
      writeFileSync(join(w.dir, `heroes/${ONE}.json`), JSON.stringify({ ...was.file(), batch }));
      const next = await again(w);
      expect((await next.view()).batch).toBeUndefined();
      expect((await next.view()).tasks.filter((q) => q.state === 'sent')).toHaveLength(3);
      await next.e.close();
    }
    rmSync(join(w.dir, 'snapshots'), { recursive: true, force: true });
  });
});

it('проверки заданий не вытесняют оценки из истории', () => {
  const run = (id: string, reason: RunRecord['reason']): RunRecord => ({ id, reason, at: AT, ms: 1, by: BY, stats: [], input: 0, output: 0, usd: null });
  const kept = recentRuns([run('оценка', 'assess'), ...Array.from({ length: 70 }, (_, i) => run(`p${i}`, 'recheck'))]);
  expect(kept).toHaveLength(61);
  expect(kept[0]!.id).toBe('оценка');
});
