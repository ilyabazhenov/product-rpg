import { chmodSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine, type Engine } from '../src/app/engine.ts';
import type { ApiLink, Hero, RunRecord, SpendRun } from '../src/contract/state.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { RunnerError } from '../src/runners/types.ts';
import type { Github } from '../src/sources/github.ts';
import { fake, type Fake } from './fakeRunner.ts';
import { put, repo, tmp } from './helpers.ts';

const no = async (): Promise<never> => { throw new Error('сети нет'); };
const github: Github = { status: async () => ({ state: 'missing', login: null }), read: no, repos: async () => [], repo: no, fetch: no, download: async () => undefined };
/** Без него движок спросил бы настоящий codex этого Mac. */
const none: Fake = { ...fake(), id: 'codex', status: async () => ({ id: 'codex', state: 'missing', version: null, pays: null, note: null, until: null, models: [], freeModel: false }) };
const engines: Engine[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const e of engines.splice(0)) await e.close(); });

/** Суббота: часов пик у DeepSeek нет. */
const run = (id: string, more: Partial<RunRecord> = {}): RunRecord => ({ id, reason: 'assess', at: '2026-12-26T12:00:00.000Z', ms: 5, by: { runner: 'claude', model: 'opus', effort: 'high' }, stats: ['ui'], input: 100, output: 10, usd: 1, turns: 1, cached: 0, ...more });
const saved = (id: string, name: string, runs: unknown[], more: object = {}): string => JSON.stringify({ version: 1, id, name, about: '', type: 'app', beast: 'owl', hue: 'violet', sources: [], createdAt: '2026-12-01T10:00:00.000Z', answers: {}, runs, ...more });
const line = (r: RunRecord, list = 'runs'): string => JSON.stringify({ list, ...r });
const link = (id: string, url: string, key = true, more: Partial<ApiLink> = {}): ApiLink => ({ id: id as ApiLink['id'], name: id, url, model: 'm', key, ...more });
const api = (runner: string, model: string) => ({ runner: runner as ApiLink['id'], model, effort: 'default' });

async function open(files: Record<string, string>, settings: object = {}, f: Fake = fake()) {
  const dir = tmp();
  put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, ...settings }), ...files });
  const start = async (): Promise<Engine> => { const e = await createEngine({ dataDir: dir, programs: createPrograms(), onState: () => undefined, runners: { claude: f, codex: none }, github }); engines.push(e); return e; };
  const e = await start();
  return { dir, e, start, of: async (): Promise<Record<string, SpendRun>> => Object.fromEntries((await e.api.spending()).runs.map((r) => [r.id, r])) };
}

describe('расход по всем героям', () => {
  it('в счёт идут герои, архив, удалённые и вид, который программа больше не проверяет; повтор — один раз', async () => {
    const w = await open({
      'heroes/hero-one.json': saved('hero-one', 'Первый', [run('a'), run('b'), run('free', { input: 0, output: 0, turns: 0, by: null, usd: null })]),
      'archive/hero-one.jsonl': [line(run('b', { usd: 9 })), line(run('old', { at: '2026-11-01T12:00:00.000Z' })), JSON.stringify({ list: 'path', at: 'x' })].join('\n'),
      'removed/hero-two.json': saved('hero-two', 'Второй', [run('c')]), 'archive/hero-two.jsonl': `${line(run('d'))}\n`,
      'heroes/hero-doc.json': saved('hero-doc', 'Текст', [run('e')], { type: 'doc' }),
    });
    const s = await w.e.api.spending();
    expect(s.missing).toEqual([]);
    expect(s.runs.map((r) => [r.id, r.hero.name, r.hero.removed ?? false, r.usd])).toEqual(expect.arrayContaining([['a', 'Первый', false, 1], ['b', 'Первый', false, 1], ['old', 'Первый', false, 1], ['c', 'Второй', true, 1], ['d', 'Второй', true, 1], ['e', 'Текст', false, 1]]));
    expect(s.runs).toHaveLength(6);
    expect(s.runs.at(-1)!.id).toBe('old');
  });
  it('чего не прочитали, о том говорим, остальное показываем; в журнале нет ни имени, ни пути', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cut = line(run('torn'));
    const w = await open({
      'heroes/hero-one.json': saved('hero-one', 'Первый', [run('a')]), 'archive/hero-one.jsonl': `${cut.slice(0, 60)}\n${line(run('b'))}\n`,
      // Оборванная запись дописана следующей строкой: ничего не пропало.
      'heroes/hero-two.json': saved('hero-two', 'Второй', [run('c')]), 'archive/hero-two.jsonl': `${cut.slice(0, 60)}\n${cut}\n`,
      'heroes/hero-shut.json': saved('hero-shut', 'Закрытый', []), 'archive/hero-shut.jsonl': line(run('x')),
      'heroes/hero-huge.json': saved('hero-huge', 'Большой', []), 'archive/hero-huge.jsonl': '',
      'removed/hero-bad.json': '{', 'removed/hero-odd.json': saved('hero-odd', 'Странный', [run('d'), 'мусор']),
    });
    chmodSync(join(w.dir, 'archive/hero-shut.jsonl'), 0);
    truncateSync(join(w.dir, 'archive/hero-huge.jsonl'), 600_000_000);
    const s = await w.e.api.spending();
    expect(s.runs.map((r) => r.id).sort()).toEqual(['a', 'b', 'c', 'd', 'torn']);
    expect([...s.missing].sort()).toEqual([null, 'Большой', 'Закрытый', 'Первый', 'Странный']);
    const said = JSON.stringify(log.mock.calls);
    expect(said).toContain('EACCES');
    expect(said).not.toMatch(/hero-|Первый|Закрытый|removed\//);
  });
  it('запись оборвалась посреди русской буквы и дописана заново — ничего не пропало', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = await open({ 'heroes/hero-one.json': saved('hero-one', 'Первый', []), 'archive/hero-one.jsonl': '' });
    const whole = Buffer.from(line(run('a', { quest: { id: 'q', title: 'Щит' } })));
    const cut = whole.subarray(0, whole.indexOf('Щит') + 1);
    writeFileSync(join(w.dir, 'archive/hero-one.jsonl'), Buffer.concat([cut, Buffer.from('\n'), whole, Buffer.from('\n')]));
    const s = await w.e.api.spending();
    expect([s.missing, s.runs.map((r) => r.id)]).toEqual([[], ['a']]);
  });
  it('папок ещё нет — расхода нет, а папка без доступа названа', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = await open({});
    expect(await w.e.api.spending()).toEqual({ runs: [], missing: [] });
    mkdirSync(join(w.dir, 'archive'));
    chmodSync(join(w.dir, 'archive'), 0);
    try { expect(await w.e.api.spending()).toEqual({ runs: [], missing: [null] }); } finally { chmodSync(join(w.dir, 'archive'), 0o700); }
  });
  it('чем платили и чья цена: ключ, своя модель, удалённое подключение, прежние записи', async () => {
    const ds = { usd: null, input: 1_000_000, output: 0 };
    const w = await open({ 'heroes/hero-one.json': saved('hero-one', 'Первый', [
      run('sub', { usd: null }), run('key', { pays: 'key' }), run('ds', { ...ds, by: api('api-deep', 'deepseek-flash') }), run('gone', { ...ds, by: api('api-gone', 'deepseek-flash') }),
      run('own', { ...ds, by: api('api-home', 'qwen') }), run('lost', { ...ds, by: api('api-none', 'deepseek-flash') }), run('router', { by: api('api-rout', 'x/y') }), run('mute', { ...ds, cached: null, by: api('api-deep', 'deepseek-flash') }), run('none', { ...ds, input: 0, cached: null, by: api('api-deep', 'deepseek-flash') }),
    ]) }, { apis: [link('api-deep', 'https://api.deepseek.com/secret-path'), link('api-gone', 'https://api.deepseek.com', true, { removed: true }), link('api-home', 'http://localhost:11434/v1', false), link('api-rout', 'https://openrouter.ai/api/v1')] });
    const r = await w.of();
    expect(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x.pays]))).toEqual({ sub: 'subscription', key: 'key', ds: 'key', gone: 'key', own: 'own', lost: 'key', router: 'key', mute: 'key', none: 'key' });
    expect([r.ds!.usd, r.gone!.usd]).toEqual([0.15, 0.15]);
    expect(r.sub!.usd).toBeCloseTo((100 * 5 + 10 * 20) / 1e6);
    expect(r.own).toMatchObject({ usd: 0 });
    expect(r.lost).toMatchObject({ usd: null, why: 'model' });
    expect(r.mute).toMatchObject({ usd: null, why: 'cache' });
    // Вписать цену можно там, где она что-то изменит. Путь адреса наружу не выходит: в нём бывает ключ.
    expect(Object.entries(r).filter(([, x]) => x.host).map(([k]) => k).sort()).toEqual(['ds', 'gone', 'mute', 'none']);
    // О кэше предупреждаем там, где от него зависит сумма.
    expect(Object.entries(r).filter(([, x]) => x.blind).map(([k]) => k)).toEqual(['mute']);
    expect(JSON.stringify(r)).not.toContain('secret-path');
  });
  it('точная модель незнакома — цену похожей не берём; сервис по API назвал её по-своему — берём выбранную', async () => {
    const w = await open({ 'heroes/hero-one.json': saved('hero-one', 'Первый', [
      run('new', { usd: null, model: 'claude-opus-9' }), run('known', { usd: null, model: 'claude-opus-5-6' }), run('api', { usd: null, by: api('api-deep', 'deepseek-flash'), model: 'своё-имя' }),
    ]) }, { apis: [link('api-deep', 'https://api.deepseek.com')] });
    const r = await w.of();
    expect(r.new).toMatchObject({ usd: null, why: 'model' });
    expect([r.known!.usd, r.api!.usd].every((x) => x! > 0)).toBe(true);
  });
  it('запись решает о себе сама: сменили вход — прошлое на месте', async () => {
    const w = await open({ 'heroes/hero-one.json': saved('hero-one', 'Первый', [run('a', { pays: 'key' }), run('b')]) });
    const r = await w.of();
    expect([r.a!.pays, r.b!.pays]).toEqual(['key', 'subscription']);
  });
});

describe('своя цена', () => {
  const files = { 'heroes/hero-one.json': saved('hero-one', 'Первый', [run('q', { usd: null, input: 1_000_000, output: 1_000_000, cached: null, by: api('api-qwen', 'qwen') })]) };
  const apis = [link('api-qwen', 'https://example.org:8443/v1', true, { removed: true })];
  it('действует и на прошлые запуски, остаётся после перезапуска, убирается', async () => {
    const w = await open(files, { apis });
    expect((await w.of()).q).toMatchObject({ usd: null, why: 'model', host: 'example.org:8443' });
    await w.e.api.setPrice('example.org:8443', 'qwen', { input: 0.2, output: 1, extra: 'x' } as never);
    expect((await w.of()).q).toMatchObject({ usd: 1.2, price: { input: 0.2, output: 1 } });
    expect((JSON.parse(readFileSync(join(w.dir, 'settings.json'), 'utf8')) as { prices: unknown }).prices).toEqual([{ host: 'example.org:8443', model: 'qwen', input: 0.2, output: 1 }]);
    await w.e.close();
    const again = await w.start();
    expect((await again.api.spending()).runs[0]!.usd).toBe(1.2);
    await again.api.setPrice('example.org:8443', 'qwen', null);
    expect((await again.api.spending()).runs[0]!.usd).toBeNull();
  });
  it('чужой адрес, негодное число и лишнюю строку не берём', async () => {
    const prices = Array.from({ length: 100 }, (_, i) => ({ host: 'example.org:8443', model: `m${i}`, input: 1, output: 1 }));
    const w = await open(files, { apis, prices: [{ host: 'x', model: 'y', input: -1, output: 1 }, 'мусор', ...prices] });
    const set = (host: unknown, model: unknown, price: unknown) => w.e.api.setPrice(host as string, model as string, price as never);
    const ok = { input: 1, output: 1 };
    for (const host of ['example.org', 'evil.org', '', null]) await expect(set(host, 'qwen', ok)).rejects.toThrow('Такого подключения нет');
    for (const model of ['', 'x'.repeat(201), 5]) await expect(set('example.org:8443', model, ok)).rejects.toThrow('какой модели');
    for (const bad of [{ input: -1, output: 1 }, { input: 1 }, { ...ok, cached: NaN }, { input: Infinity, output: 1 }, { input: 10_001, output: 1 }, '1', []]) await expect(set('example.org:8443', 'qwen', bad)).rejects.toThrow('от 0 до 10 000');
    await expect(set('example.org:8443', 'qwen', ok)).rejects.toThrow('не больше 100');
    await set('example.org:8443', 'm5', { input: 2, output: 2 });
    const now = (await w.e.api.state()).settings.prices;
    expect([now.length, now.find((p) => p.model === 'm5')!.input]).toEqual([100, 2]);
  });
});

describe('новые запуски', () => {
  const live = (path: string): Record<string, string> => ({ 'heroes/hero-one.json': saved('hero-one', 'Первый', [], { sources: [{ id: 'src-one', kind: 'folder', path, remote: null }], readers: ['claude'] }) });
  it('запись знает, чем платили и какая модель ответила', async () => {
    const w = await open(live(repo({ 'src/a.ts': 'export const a = 1;\n' })));
    await vi.waitFor(async () => { expect((await w.e.api.state()).runners.find((x) => x.id === 'claude')).toBeTruthy(); });
    await w.e.api.assess('hero-one', ['ui'], { runner: 'claude', model: 'opus', effort: 'high' }, true);
    await w.e.idle();
    expect((await w.e.api.state()).heroes[0]!.runs.at(-1)).toMatchObject({ pays: 'subscription', model: 'claude-opus-5-5' });
  });
  it('героя удалили посреди проверки: пока идёт — не в счёте, потом расход цел, и возврат его не теряет', async () => {
    const f = fake();
    let asked = (): void => undefined;
    const begun = new Promise<void>((r) => { asked = r; });
    f.ask = async (a) => {
      asked();
      await new Promise((r) => a.signal?.addEventListener('abort', r));
      throw Object.assign(new RunnerError('stopped', 'Остановлено'), { usage: { input: 1_000_000, output: 0, usd: null, turns: 3, cached: 1_000_000 }, model: 'claude-opus-5-6' });
    };
    const w = await open(live(repo({ 'src/a.ts': 'export const a = 1;\n' })), {}, f);
    await w.e.api.assess('hero-one', ['ui'], { runner: 'claude', model: 'opus', effort: 'high' }, true);
    await begun;
    expect((await w.e.api.spending()).runs).toEqual([]);
    await w.e.api.removeHero('hero-one');
    await w.e.idle();
    const [r] = (await w.e.api.spending()).runs;
    expect(r).toMatchObject({ hero: { name: 'Первый', removed: true }, model: 'opus' });
    expect(r!.usd).toBeGreaterThanOrEqual(0.2);
    const left = (JSON.parse(readFileSync(join(w.dir, 'removed/hero-one.json'), 'utf8')) as Hero).left;
    expect(left).toMatchObject({ stats: ['ui'] });
    await w.e.api.restoreHero('hero-one');
    expect((await w.e.api.spending()).runs.map((x) => x.hero)).toEqual([{ id: 'hero-one', name: 'Первый' }]);
  });
});
