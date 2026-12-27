import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { write } from '../src/app/archive.ts';
import type { Hero } from '../src/contract/state.ts';
import { appendLines } from '../src/platform/files.ts';
import { add, mend, type Mending, type Shape } from '../src/store/archive.ts';
import { pastRuns } from '../src/store/spend.ts';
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
    const broken = readdirSync(heroes).filter((f) => /\.(broken|reset)-/.test(f));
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
  const aside = (dir: string): string[] => readdirSync(join(dir, 'heroes')).filter((f) => /\.(broken|reset)-/.test(f));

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

describe('запасная копия архива', () => {
  const row = (n: number): string => JSON.stringify({ list: 'changes', at: `c${n}` });
  const text = (...n: number[]): string => n.map((x) => `${row(x)}\n`).join('');
  /** Архив из трёх записей и всё, что лежит рядом с ним. */
  async function made(): Promise<{ f: string; read: (tail?: string) => string; aside: string; told: Shape[]; how: Mending }> {
    const f = join(tmp(), 'a.jsonl');
    const aside = `${f}.broken`;
    const told: Shape[] = [];
    const how: Mending = { aside, count: 3, tell: (x) => { told.push(x); } };
    await add(f, [row(1), row(2)], { ...how, count: 0 });
    await add(f, [row(3)], how);
    expect(told).toEqual([]);
    return { f, read: (tail = '') => readFileSync(`${f}${tail}`, 'utf8'), aside, told, how };
  }

  it('копия догоняет архив после каждой записи', async () => {
    const { read } = await made();
    expect([read(), read('.bak')]).toEqual([text(1, 2, 3), text(1, 2, 3)]);
  });

  it.each([
    ['строка испорчена', `${row(1)}\n{"list":"cha\u0000\n${row(3)}\n`], ['конец обрезан', `${row(1)}\n${row(2).slice(0, 9)}`], ['файл пуст', ''], ['мусор вместо файла', '\u0000\u0000\u0000\n'], ['файла нет', null],
  ])('%s — записи возвращаются, испорченное отложено', async (_, bad) => {
    const { f, read, aside, told, how } = await made();
    if (bad === null) rmSync(f); else writeFileSync(f, bad);
    expect(await mend(f, how)).toBe('mended');
    expect([read(), read('.bak')]).toEqual([text(1, 2, 3), text(1, 2, 3)]);
    if (bad === null) expect(existsSync(aside)).toBe(false); else expect(read('.broken')).toBe(bad);
    expect(await mend(f, { ...how, aside: `${aside}2` })).toBe('whole');
    expect(told).toEqual(['mended']);
    expect(existsSync(`${aside}2`)).toBe(false);
  });

  it('испорчены обе — целое собираем из двух, о потере говорим, оба файла отложены', async () => {
    const { f, read, told, how } = await made();
    const [bad, bak] = [`${row(1)}\nx\ny\n`, `z\n${row(2)}\nz\n`];
    writeFileSync(f, bad); writeFileSync(`${f}.bak`, bak);
    expect(await mend(f, how)).toBe('lost');
    expect([read().startsWith(text(2, 1)), read('.broken'), read('.broken.bak')]).toEqual([true, bad, bak]);
    expect(await mend(f, how)).toBe('whole');
    expect(told).toEqual(['lost']);
  });

  it('испорчена только копия — обновляем её, говорить не о чем', async () => {
    const { f, read, aside, told, how } = await made();
    writeFileSync(`${f}.bak`, 'x\n');
    expect(await mend(f, how)).toBe('whole');
    expect([read('.bak'), existsSync(aside), read('.broken.bak'), told]).toEqual([text(1, 2, 3), false, 'x\n', []]);
  });

  it('запись оборвали — это не порча: её допишут целиком', async () => {
    const { f, read, aside, how } = await made();
    writeFileSync(f, `${read()}${row(4).slice(0, 20)}`);
    expect(await mend(f, how)).toBe('whole');
    expect(await add(f, [row(4)], how)).toBe('whole');
    expect(await mend(f, how)).toBe('whole');
    expect([read().includes(`${row(4)}\n`), existsSync(aside)]).toEqual([true, false]);
  });

  it('запись распалась на две строки, а копия цела — вернули всё', async () => {
    const { f, how, told } = await made();
    writeFileSync(f, `${row(1)}\n${row(2).slice(0, 9)}\n!${row(2).slice(9)}\n${row(3)}\n`);
    expect(await mend(f, how)).toBe('mended');
    expect(told).toEqual(['mended']);
  });

  it('за записями остался мусор — убираем молча: все записи на месте', async () => {
    const { f, read, how, told } = await made();
    writeFileSync(f, `${read()}\u0000\u0000`);
    await add(f, [row(4)], how);
    expect(await mend(f, { ...how, count: 4 })).toBe('whole');
    expect([read(), told]).toEqual([text(1, 2, 3, 4), []]);
  });

  it('пустой архив и копия с испорченными строками — вернули не всё, так и говорим', async () => {
    const { f, how, told } = await made();
    writeFileSync(f, ''); writeFileSync(`${f}.bak`, `${row(1)}\nx\ny\n`);
    expect(await mend(f, how)).toBe('lost');
    expect(told).toEqual(['lost']);
  });

  it('обрезан по целой строке, а в копии испорчена как раз она — о потере говорим', async () => {
    const { f, read, how } = await made();
    writeFileSync(f, text(1, 2)); writeFileSync(`${f}.bak`, `${text(1, 2)}x\n`);
    expect(await mend(f, how)).toBe('lost');
    expect(read('.broken.bak')).toBe(`${text(1, 2)}x\n`);
  });

  it('в копии запись с тем же номером разошлась — верим архиву и не двоим', async () => {
    const f = join(tmp(), 'a.jsonl');
    const how: Mending = { aside: `${f}.broken`, count: 3, tell: () => { throw new Error('говорить не о чем'); } };
    const run = (n: number): string => `${JSON.stringify({ list: 'runs', id: 'r1', input: n })}\n`;
    writeFileSync(f, run(5)); writeFileSync(`${f}.bak`, run(7));
    expect(await mend(f, how)).toBe('whole');
    expect([readFileSync(f, 'utf8'), readFileSync(`${f}.bak`, 'utf8')]).toEqual([run(5), run(5)]);
  });

  it('копия не читается: целый архив пишется дальше, а испорченный ждёт', async () => {
    const { f, read, how } = await made();
    chmodSync(`${f}.bak`, 0);
    expect(await add(f, [row(4)], how)).toBe('whole');
    expect([read(), read('.bak')]).toEqual([text(1, 2, 3, 4), text(1, 2, 3, 4)]);
    chmodSync(`${f}.bak`, 0); writeFileSync(f, 'x\n');
    await expect(mend(f, how)).rejects.toThrow('EACCES');
    expect(read()).toBe('x\n');
  });

  it('копия не обновилась — о потере всё равно сказано', async () => {
    const { f, how, told } = await made();
    writeFileSync(f, 'x\ny\nz\nw\n');
    mkdirSync(`${f}.bak.tmp`);
    // По счёту героя записей четыре, а в копии три.
    expect(await mend(f, { ...how, count: 4 })).toBe('lost');
    expect(told).toEqual(['lost']);
  });

  it('программа проверяет архив при запуске и говорит, чей он', async () => {
    const dir = tmp();
    const f = join(dir, 'archive/hero-one.jsonl');
    put(dir, { 'heroes/hero-one.json': saved({ archived: 2 }), 'archive/hero-one.jsonl': text(1), 'archive/hero-one.jsonl.bak': text(1, 2) });
    const e = await engine(fake(no), dir);
    await expect.poll(async () => (await e.api.state()).restored).toEqual([expect.stringMatching(/«Первый» был повреждён, записи вернули.*hero-one\.jsonl$/)]);
    expect(readFileSync(f, 'utf8')).toBe(text(1, 2));
  });

  it('архив, сделанный до этой версии, получает копию; пропавший совсем назван', async () => {
    const dir = tmp();
    put(dir, { 'heroes/hero-one.json': saved({ archived: 1 }), 'archive/hero-one.jsonl': text(1) });
    const store = new Store(dir);
    const h = await one(store);
    await store.checkArchives([h]);
    expect([readFileSync(join(dir, 'archive/hero-one.jsonl.bak'), 'utf8'), store.restored]).toEqual([text(1), []]);
    rmSync(join(dir, 'archive'), { recursive: true });
    await store.checkArchives([h]); await store.checkArchives([h]);
    expect(store.restored).toEqual([expect.stringContaining('пропал или пуст')]);
    // Следующий запуск о том же молчит, а «Расход» знает, что сумма неполная.
    const next = new Store(dir);
    await next.checkArchives([await one(next)]);
    expect(next.restored).toEqual([]);
    expect((await pastRuns(dir, new Set(['hero-one']))).map((p) => p.torn)).toEqual([true]);
  });
});

describe('испорченные настройки', () => {
  const link = { id: 'api-abcd', name: 'Свой', url: 'https://example.test/v1', model: 'm' };
  const price = { host: 'example.test', model: 'm', input: 1, output: 2 };
  const whole = JSON.stringify({ version: 1, welcomed: true, apis: [link], prices: [price] });
  const aside = (dir: string): string[] => readdirSync(dir).filter((f) => /\.(broken|reset)-/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).sort();

  it('первый запуск — молчим', async () => {
    const store = new Store(tmp());
    expect([(await store.settings()).welcomed, store.restored]).toEqual([false, []]);
  });

  it('не читаются ни файл, ни копия — говорим о сбросе, оба файла отложены', async () => {
    const dir = tmp();
    put(dir, { 'settings.json': '{"ver', 'settings.json.bak': '[]' });
    const store = new Store(dir);
    const s = await store.settings();
    expect([s.apis, s.welcomed]).toEqual([[], false]);
    expect(store.restored).toEqual([expect.stringContaining('они сброшены')]);
    // Сменили язык на первом экране: окно откроется заново, а человек о сбросе ещё не прочёл.
    await store.changeSettings(s, { language: 'en' });
    const other = new Store(dir);
    await other.settings();
    expect(other.restored).toEqual([expect.stringContaining('они сброшены')]);
    await store.changeSettings(s, { welcomed: true });
    await store.saveSettings(s);
    expect(aside(dir)).toEqual(['[]', '{"ver']);
    const again = new Store(dir);
    expect([(await again.settings()).welcomed, again.restored]).toEqual([true, []]);
  });

  it('файл испорчен, копия цела — подключения и цены на месте, копию не затёрли', async () => {
    const dir = tmp();
    put(dir, { 'settings.json': '{"ver', 'settings.json.bak': whole });
    const store = new Store(dir);
    const s = await store.settings();
    expect([s.apis, s.prices.length, store.restored]).toEqual([[link], 1, [expect.stringContaining('прежняя копия')]]);
    // Записали сразу: следующий запуск о том же молчит.
    const next = new Store(dir);
    await next.settings();
    expect(next.restored).toEqual([]);
    expect([readFileSync(join(dir, 'settings.json.bak'), 'utf8'), aside(dir)]).toEqual([whole, ['{"ver']]);
  });

  it('открыли из копии до первого входа — о сбросе потом не говорим', async () => {
    const dir = tmp();
    put(dir, { 'settings.json': '{"ver', 'settings.json.bak': JSON.stringify({ version: 1, welcomed: false }) });
    await new Store(dir).settings();
    const next = new Store(dir);
    await next.settings();
    expect(next.restored).toEqual([]);
  });

  it('негодное подключение или цена — остальные целы, исходный файл отложен', async () => {
    const dir = tmp();
    const text = JSON.stringify({ version: 1, welcomed: true, apis: [link, { id: 'x' }], prices: [price, 5] });
    put(dir, { 'settings.json': text });
    const store = new Store(dir);
    const s = await store.settings();
    expect([s.apis, s.prices.length, store.restored]).toEqual([[link], 1, [expect.stringContaining('некоторые подключения')]]);
    expect(aside(dir)).toEqual([text]);
  });

  it('прежний файл без цен и подключений — молчим', async () => {
    const dir = tmp();
    put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true }) });
    const store = new Store(dir);
    await store.settings();
    expect(store.restored).toEqual([]);
  });
});
