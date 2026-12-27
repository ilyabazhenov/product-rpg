import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { write } from '../src/app/archive.ts';
import type { Hero } from '../src/contract/state.ts';
import { appendLines } from '../src/platform/files.ts';
import { Store } from '../src/store/store.ts';
import { closeAll, engine, fake, no } from './appWorld.ts';
import { put, tmp } from './helpers.ts';

afterEach(closeAll);

const saved = (more: object = {}): string => JSON.stringify({ version: 1, id: 'hero-one', name: 'Первый', about: 'целая', type: 'app', beast: 'owl', hue: 'violet', sources: [], createdAt: '2026-12-01T10:00:00.000Z', answers: {}, ...more });
const one = async (store: Store): Promise<Hero> => (await store.heroes())[0]!;
const lines = (dir: string): { list: string; at?: string }[] => readFileSync(join(dir, 'archive/hero-one.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { list: string; at?: string });

describe('повреждённый файл героя', () => {
  it('открывается прежняя копия, а запись её не портит', async () => {
    const dir = tmp();
    const heroes = join(dir, 'heroes');
    put(dir, { 'heroes/hero-one.json': '{"version":1,"id":"hero-o', 'heroes/hero-one.json.bak': saved() });
    const store = new Store(dir);
    const h = await one(store);
    expect(h.about).toBe('целая');
    expect(store.restored).toEqual([expect.stringContaining('«Первый»')]);
    h.about = 'новая';
    await store.saveHero(h);
    // Целая копия осталась, повреждённое лежит отдельно.
    expect(readFileSync(join(heroes, 'hero-one.json.bak'), 'utf8')).toBe(saved());
    const broken = readdirSync(heroes).filter((f) => f.includes('.broken-'));
    expect(broken).toHaveLength(1);
    expect(readFileSync(join(heroes, broken[0]!), 'utf8')).toBe('{"version":1,"id":"hero-o');
    // Следующая запись — обычная: копия снова прежний целый файл.
    h.about = 'ещё новее';
    await store.saveHero(h);
    expect((JSON.parse(readFileSync(join(heroes, 'hero-one.json.bak'), 'utf8')) as Hero).about).toBe('новая');
    const again = new Store(dir);
    expect((await again.heroes()).map((x) => x.about)).toEqual(['ещё новее']);
    expect([again.restored, again.problems]).toEqual([[], []]);
  });
});

describe('негодная запись в целом файле', () => {
  const flaw = { what: 'место', file: 'a.ts', quote: 'x', harm: true };
  const word = { check: 'Н11', version: 1, kind: 'meant', why: 'так задумано', at: '2026-12-01T10:00:00.000Z' };
  const plan = { key: 'Н11', title: 'Хранить копию', why: '', checks: ['Н11'], gains: [] };
  const step = { at: word.at, from: 1, to: 2, note: '', title: '', of: 3, items: [] };
  const good = {
    tasks: { id: 'q-1', text: 'т', base: {}, state: 'sent', plan }, accepted: { ...word, flaw }, objections: { ...word, flaw, agent: 'Claude Code' },
    runs: { id: 'r-1', reason: 'assess', at: word.at, ms: 1, input: 1, output: 1, usd: 1, by: null, stats: [] }, changes: { at: word.at, stat: 'sec', from: 1, to: 2, note: '' }, path: step,
  };
  const names = { tasks: 'задания', accepted: 'принятые находки', objections: 'возражения', runs: 'запуски', changes: 'история характеристик', path: 'путь героя' };
  const aside = (dir: string): string[] => readdirSync(join(dir, 'heroes')).filter((f) => f.includes('.broken-'));

  it.each(Object.keys(good) as (keyof typeof good)[])('%s: годные целы, о потере сказано, исходный файл отложен', async (k) => {
    const dir = tmp();
    const text = saved({ ...Object.fromEntries(Object.entries(good).map(([x, v]) => [x, [v]])), [k]: [good[k], { id: 'мусор' }] });
    // В прежней копии эта запись могла быть ещё целой.
    const bak = saved({ about: 'прежняя' });
    put(dir, { 'heroes/hero-one.json': text, 'heroes/hero-one.json.bak': bak });
    const store = new Store(dir);
    const h = await one(store);
    for (const x of Object.keys(good) as (keyof typeof good)[]) expect(h[x]).toHaveLength(1);
    expect(store.problems).toEqual([]);
    expect(store.restored).toEqual([expect.stringContaining(`(${names[k]})`)]);
    expect(store.restored[0]).toContain(join(dir, 'heroes/hero-one.json'));
    await store.saveHero(h);
    await store.saveHero(h);
    // Вторая запись отложенного не трогает и второй копии не делает.
    expect(aside(dir).map((f) => readFileSync(join(dir, 'heroes', f), 'utf8')).sort()).toEqual([text, bak].sort());
    const again = new Store(dir);
    expect((await one(again))[k]).toHaveLength(1);
    expect(again.restored).toEqual([]);
  });

  it('всё прочиталось, а лишнее убрано по делу — ни сообщения, ни копии', async () => {
    const dir = tmp();
    const tasks = [good.tasks, good.tasks, { ...good.tasks, id: 'q-2', state: 'open', plan: { ...plan, key: 'Н1', checks: ['Н1'] } }];
    const accepted = Array.from({ length: 105 }, (_, i) => ({ ...good.accepted, why: `${i}`, fresh: 'поле новой версии' }));
    put(dir, { 'heroes/hero-one.json': saved({ tasks, accepted, quest: null, runs: [good.runs], novel: 1 }) });
    const store = new Store(dir);
    const h = await one(store);
    expect([h.tasks.length, h.accepted!.length]).toEqual([1, 100]);
    await store.saveHero(h);
    expect([store.restored, aside(dir)]).toEqual([[], []]);
  });

  it('основной файл испорчен, а в прежней копии негодная запись — отложены оба', async () => {
    const dir = tmp();
    const bak = saved({ tasks: [good.tasks, 5] });
    put(dir, { 'heroes/hero-one.json': '{"ver', 'heroes/hero-one.json.bak': bak });
    const store = new Store(dir);
    const h = await one(store);
    expect(store.restored).toEqual([expect.stringContaining('прежняя копия'), expect.stringMatching(/hero-one\.json\.bak$/)]);
    await store.saveHero(h);
    await store.saveHero(h);
    expect(aside(dir).map((f) => readFileSync(join(dir, 'heroes', f), 'utf8')).sort()).toEqual([bak, '{"ver'].sort());
  });

  it('у задания испорчены места — задание остаётся, исходный файл отложен', async () => {
    const dir = tmp();
    const text = saved({ tasks: [{ ...good.tasks, places: { Н11: [{ ...flaw, harm: 'да' }] } }] });
    put(dir, { 'heroes/hero-one.json': text });
    const store = new Store(dir);
    const h = await one(store);
    expect([h.tasks.length, h.tasks[0]!.places, store.restored.length]).toEqual([1, undefined, 1]);
    await store.saveHero(h);
    expect(aside(dir).map((f) => readFileSync(join(dir, 'heroes', f), 'utf8'))).toEqual([text]);
  });

  it('запись не удаётся раз за разом — отложенная копия одна', async () => {
    const dir = tmp();
    put(dir, { 'heroes/hero-one.json': saved({ tasks: [5] }), 'heroes/hero-one.json.bak': saved() });
    const store = new Store(dir);
    const h = await one(store);
    // Файл с защитой: копия с него снимается, а заменить его нельзя.
    execFileSync('chflags', ['uchg', join(dir, 'heroes/hero-one.json')]);
    try { for (let i = 0; i < 3; i += 1) await expect(store.saveHero(h)).rejects.toThrow(); } finally { execFileSync('chflags', ['nouchg', join(dir, 'heroes/hero-one.json')]); for (const f of aside(dir)) execFileSync('chflags', ['nouchg', join(dir, 'heroes', f)]); }
    expect(aside(dir)).toHaveLength(2);
    await store.saveHero(h);
    expect(aside(dir)).toHaveLength(2);
  });

  it('героя удалили до первой записи — исходный файл цел', async () => {
    const dir = tmp();
    const text = saved({ tasks: [good.tasks, 5] });
    put(dir, { 'heroes/hero-one.json': text });
    const store = new Store(dir);
    await store.removeHero(await one(store));
    expect(aside(dir).map((f) => readFileSync(join(dir, 'heroes', f), 'utf8'))).toEqual([text]);
  });
});

it('героя с повреждённым файлом удалили до первой записи — повреждённый файл цел', async () => {
  const dir = tmp();
  put(dir, { 'heroes/hero-one.json': '{"ver', 'heroes/hero-one.json.bak': saved() });
  const store = new Store(dir);
  await store.removeHero(await one(store));
  const left = readdirSync(join(dir, 'heroes'));
  expect(left).toEqual([expect.stringContaining('hero-one.json.broken-')]);
  expect(readFileSync(join(dir, 'heroes', left[0]!), 'utf8')).toBe('{"ver');
  expect((await store.restoreHero('hero-one'))!.about).toBe('целая');
});

describe('старая история', () => {
  const changes = Array.from({ length: 230 }, (_, i) => ({ at: `c${i}`, stat: 'sec', from: 1, to: 2, note: `n${i}` }));
  it('уходит в архив, а не пропадает', async () => {
    const dir = tmp();
    put(dir, { 'heroes/hero-one.json': saved({ changes }) });
    const store = new Store(dir);
    const h = await one(store);
    h.trials = Array.from({ length: 23 }, (_, i) => ({ id: `t${i}`, at: `t${i}`, attacks: [], spares: [] }) as unknown as Hero['trials'][number]);
    const had = h.changes.length;
    await write(store, h);
    expect([h.changes.length, h.trials.length, h.trials[0]!.at]).toEqual([200, 20, 't3']);
    expect(h.archived).toBe(had - 200 + 3);
    expect(lines(dir).filter((l) => l.list === 'trials').map((l) => l.at)).toEqual(['t0', 't1', 't2']);
    expect(lines(dir)).toHaveLength(h.archived!);
    await write(store, h);
    expect(lines(dir)).toHaveLength(h.archived!);
    expect((await one(new Store(dir))).archived).toBe(h.archived);
  });
  it('архив не записался — история остаётся целой', async () => {
    const dir = tmp();
    put(dir, { 'heroes/hero-one.json': saved({ changes }), 'archive/x': '' });
    const store = new Store(dir);
    const h = await one(store);
    const had = h.changes.length;
    chmodSync(join(dir, 'archive'), 0o500);
    try { await expect(write(store, h)).rejects.toThrow(); } finally { chmodSync(join(dir, 'archive'), 0o700); }
    expect([h.changes.length, h.archived]).toEqual([had, undefined]);
    await write(store, h);
    expect(h.changes).toHaveLength(200);
  });
  it('героя удалили, пока пишется архив, — файл не возвращается', async () => {
    const dir = tmp();
    put(dir, { 'heroes/hero-one.json': saved({ changes }) });
    const store = new Store(dir);
    const h = await one(store);
    let here = true;
    const writing = write(store, h, () => here);
    here = false;
    await Promise.all([writing, store.removeHero(h)]);
    expect(readdirSync(join(dir, 'heroes'))).toEqual([]);
    // Вернули — история на месте, и в архив она уходит без повторов.
    const back = (await store.restoreHero('hero-one'))!;
    await write(store, back);
    expect([back.changes.length, lines(dir).length]).toEqual([200, back.archived]);
  });
  it('повтор после сбоя записей не удваивает, оборванную строку не склеивает', async () => {
    const f = join(tmp(), 'a.jsonl');
    await appendLines(f, ['{"n":1}', '{"n":2}']);
    put(join(f, '..'), { 'a.jsonl': `${readFileSync(f, 'utf8')}{"n":` });
    await appendLines(f, ['{"n":2}', '{"n":3}']);
    expect(readFileSync(f, 'utf8').split('\n')).toEqual(['{"n":1}', '{"n":2}', '{"n":', '{"n":3}', '']);
  });
  it('окно знает, сколько записей в архиве и где он', async () => {
    const dir = tmp();
    put(dir, { 'heroes/hero-one.json': saved({ changes }) });
    const e = await engine(fake(no), dir);
    await e.api.updateHero('hero-one', { name: 'Другое имя' });
    const h = await e.view('hero-one');
    // Запуск сам добавляет запись о пересчёте, поэтому сверяем с файлом.
    expect(lines(dir).filter((l) => l.list === 'changes').map((l) => l.at).slice(0, 30)).toEqual(changes.slice(0, 30).map((c) => c.at));
    expect(h.archive).toEqual({ count: lines(dir).length, path: join(dir, 'archive/hero-one.jsonl') });
    expect(h.changes).toHaveLength(200);
    expect(existsSync(h.archive!.path)).toBe(true);
    expect(h).not.toHaveProperty('archived');
  });
});
