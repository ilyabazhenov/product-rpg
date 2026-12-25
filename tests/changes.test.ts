import { afterEach, describe, expect, it } from 'vitest';
import { APP, BY, clean, closeAll, draft, engine, fake, flaw, no, yes, type Fake, type Say } from './appWorld.ts';
import { RunnerError } from '../src/runners/types.ts';
import { kitOf } from '../src/core/checks.ts';
import { commit, g, pptx, put, repo } from './helpers.ts';
import type { HeroView, Only } from '../src/contract/state.ts';

afterEach(closeAll);
/** Живых прогонов в коде нет: о них честный ответ — «неизвестно». */
const say: Say = (id) => (id === 'И1' || id === 'И4' ? { ...no(id), verdict: 'неизвестно' } : yes(id));
const NEW = 'export const more = (a: number): number => a + 1;\n';
type E = Awaited<ReturnType<typeof engine>>;
const run = async (e: E, id: string, only?: Only): Promise<HeroView> => { await e.api.assess(id, ['ui'], BY, true, only); await e.idle(); return e.view(id); };
const start = async (claude: Fake, files: Record<string, string> = APP): Promise<{ e: E; id: string; dir: string }> => {
  const dir = repo(files);
  const e = await engine(claude);
  const id = await e.api.addHero(draft(dir));
  await run(e, id);
  for (const l of [claude.asks, claude.hunts, claude.sifts]) l.splice(0);
  claude.rechecks.splice(0); claude.confirms.splice(0);
  return { e, id, dir };
};
const calls = (c: Fake): number => c.asks.length + c.hunts.length + c.sifts.length + c.rechecks.length + c.confirms.length;
const byModel = (h: HeroView): string[] => Object.values(h.answers).filter((a) => a.judge.by === 'model').map((a) => a.id);
/** Просмотрел всё, что просили. */
const seenAll = (id: string): Record<string, unknown> => ({ ...clean(id), seen: Array.from({ length: 20 }, (_, i) => i + 1) });

describe('код тот же', () => {
  it('пересчёт не зовёт модель и оставляет ответы, слова человека и день полного чтения', async () => {
    const claude = fake(say);
    const { e, id } = await start(claude);
    const [first, ...rest] = byModel(await e.view(id));
    await e.api.dispute(id, first!, 'no', 'Не согласен');
    const was = structuredClone(await e.view(id));
    expect(await e.api.changesOf(id, ['ui'], BY)).toMatchObject({ block: null, files: 0, ask: 0, old: false });
    const now = await run(e, id, 'free');
    expect(calls(claude)).toBe(0);
    expect(now.left).toBeNull();
    expect(now.answers[first!]).toMatchObject({ verdict: 'no', judge: { by: 'user' } });
    for (const x of rest) expect(now.answers[x]).toMatchObject({ verdict: was.answers[x]!.verdict, why: was.answers[x]!.why, at: was.answers[x]!.at, base: was.answers[x]!.base });
    expect(now.answers[rest[0]!]!.kept?.base).toEqual(was.answers[rest[0]!]!.base);
    expect(now.summaries).toEqual(was.summaries);
    expect(now.readAt).toEqual(was.readAt);
    expect(now.runs.at(-1)).toMatchObject({ changes: true, by: null, input: 0, end: { how: 'done' }, reread: { files: 0, again: 0, kept: rest.length + 1 }, level: { from: was.level.level, to: was.level.level } });
  });
  it('другая модель — только весь продукт', async () => {
    const claude = fake(say);
    const { e, id } = await start(claude);
    const other = { ...BY, model: 'sonnet' };
    expect((await e.api.changesOf(id, ['ui'], other)).block).toBe('model');
    await e.api.assess(id, ['ui'], other, true, 'changes'); await e.idle();
    expect(calls(claude)).toBe(0);
    expect((await e.view(id)).left).toMatchObject({ why: expect.stringContaining('другая модель') as string });
    expect((await e.view(id)).left!.changes).toBeUndefined();
  });
  it('ответов ещё не было — сравнивать нечего', async () => {
    const e = await engine(fake(say));
    const id = await e.api.addHero(draft(repo(APP)));
    expect((await e.api.changesOf(id, ['ui'], BY)).block).toBe('none');
  });
});

describe('код менялся', () => {
  it('правка мимо: спрашиваем только, что она задела', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id) });
    const { e, id, dir } = await start(claude);
    commit(dir, { 'docs/note.md': 'Заметка\n' });
    const was = structuredClone(await e.view(id));
    expect(await e.api.changesOf(id, ['ui'], BY)).toMatchObject({ block: null, files: 1 });
    const now = await run(e, id, 'changes');
    expect(now.left).toBeNull();
    expect(claude.sifts).toHaveLength(1);
    expect(claude.sifts[0]!.a.prompt).toContain('> +Заметка');
    expect(claude.sifts[0]!.a.turns).toBe(15);
    expect(claude.asks).toHaveLength(0);
    for (const x of byModel(was)) expect(now.answers[x]!.at).toBe(was.answers[x]!.at);
  });
  it('названное спрашиваем заново, остальное оставляем', async () => {
    let hit = '';
    const claude = fake(say, { hunt: (id) => seenAll(id), sift: (ids) => { hit = ids.at(-1)!; return undefined; } });
    const { e, id, dir } = await start(claude);
    commit(dir, { 'docs/note.md': 'Заметка\n' });
    const ask = claude.ask.bind(claude);
    claude.ask = async (a) => { const r = await ask(a); return a.kind === 'sift' ? { ...r, json: { ...(r.json as object), touched: [{ id: hit, why: 'задело' }] } } : r; };
    const was = structuredClone(await e.view(id));
    const now = await run(e, id, 'changes');
    const again = [...claude.asks, ...claude.hunts].flatMap((x) => x.ids);
    expect(new Set(again)).toEqual(new Set([hit]));
    expect(now.answers[hit]!.at).not.toBe(was.answers[hit]!.at);
  });
  it('разбор дважды не по форме — задетыми считаем все', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id), sift: () => ({ touched: 'нет' }) });
    const { e, id, dir } = await start(claude);
    commit(dir, { 'docs/note.md': 'Заметка\n' });
    const now = await run(e, id, 'changes');
    expect(claude.sifts).toHaveLength(2);
    const again = new Set([...claude.asks, ...claude.hunts].flatMap((x) => x.ids));
    for (const x of byModel(now)) expect(again.has(x), x).toBe(true);
  });
  it('изменились строки ответа — спрашиваем без разбора', async () => {
    const claude = fake((id) => no(id));
    const { e, id, dir } = await start(claude, APP);
    commit(dir, { 'src/sum.ts': NEW });
    await run(e, id, 'changes');
    expect(claude.asks.length + claude.sifts.length).toBeGreaterThan(0);
  });
  it('правка больше предела — только весь продукт, и после снимка тоже', async () => {
    const claude = fake(say);
    const { e, id, dir } = await start(claude);
    commit(dir, { 'src/big.ts': `export const x = 1; // ${'слово '.repeat(20)}\n`.repeat(1500) });
    expect((await e.api.changesOf(id, ['ui'], BY)).block).toBe('big');
    const now = await run(e, id, 'changes');
    expect(calls(claude)).toBe(0);
    expect(now.left).toMatchObject({ stats: ['ui'], why: expect.stringContaining('слишком много') as string });
  });
  it('правку раздул один давний ответ — спрашиваем его, а остальным хватает своей', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id) });
    const dir = repo(APP);
    const e = await engine(claude);
    const id = await e.api.addHero(draft(dir));
    // Характеристики отвечены по разным коммитам, и между ними — огромная правка.
    await e.api.assess(id, ['arc'], BY, true); await e.idle();
    commit(dir, { 'docs/big.md': `${'слово '.repeat(20)}\n`.repeat(2500) });
    await e.api.assess(id, ['ui', 'sec', 'arm'], BY, true); await e.idle();
    commit(dir, { 'docs/note.md': 'Заметка\n' });
    claude.asks.splice(0);
    const stats = ['arc', 'ui', 'sec', 'arm'] as const;
    const c = await e.api.changesOf(id, [...stats], BY);
    expect(c).toMatchObject({ block: null, files: 1 });
    expect(c.ask).toBeGreaterThan(0);
    await e.api.assess(id, [...stats], BY, true, 'changes'); await e.idle();
    expect((await e.view(id)).left).toBeNull();
    const ids = claude.asks.flatMap((x) => x.ids);
    expect(ids.some((x) => x.startsWith('А'))).toBe(true);
    expect(ids.filter((x) => x.startsWith('И'))).toEqual([]);
  });
  it('пересчёт без исполнителя, а код изменился — модель не зовём', async () => {
    const claude = fake(say);
    const { e, id, dir } = await start(claude);
    commit(dir, { 'src/sum.ts': NEW });
    const now = await run(e, id, 'free');
    expect(calls(claude)).toBe(0);
    expect(now.left).toMatchObject({ changes: true, why: expect.stringContaining('код изменился') as string });
  });
  it('секреты в правке спрятаны, удалённого .env в ней нет', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id) });
    const key = `ghp_${'a1B2c3D4'.repeat(5).slice(0, 36)}`; // leak-ok
    const { e, id, dir } = await start(claude, { ...APP, 'docs/old.md': `Ключ ${key}\n`, '.env': 'X=1\n', '.gitignore': '' });
    commit(dir, { 'docs/old.md': `Ключ ${key}\nНовая строка\n` });
    g(dir, 'rm', '-q', '.env'); g(dir, 'commit', '-qm', 'без env');
    await run(e, id, 'changes');
    const text = claude.sifts.map((s) => s.a.prompt).join('\n');
    expect(text).toContain('Новая строка');
    expect(text).not.toContain(key);
    expect(text).not.toContain('X=1');
  });
});

describe('поиск в изменённом', () => {
  const sec = async (e: E, id: string, only?: Only): Promise<HeroView> => { await e.api.assess(id, ['sec'], BY, true, only); await e.idle(); return e.view(id); };
  const begin = async (claude: Fake): Promise<{ e: E; id: string; dir: string }> => {
    const dir = repo(APP);
    const e = await engine(claude);
    const id = await e.api.addHero(draft(dir));
    await sec(e, id);
    for (const l of [claude.asks, claude.hunts, claude.sifts]) l.splice(0);
    claude.rechecks.splice(0); claude.confirms.splice(0);
    return { e, id, dir };
  };
  it('обязательные проверки ищут в новом файле, первый ответ не повторяем', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id) });
    const { e, id, dir } = await begin(claude);
    commit(dir, { 'src/more.ts': NEW });
    const now = await sec(e, id, 'changes');
    expect(now.left).toBeNull();
    const near = claude.hunts.filter((h) => h.a.prompt.includes('Весь продукт заново не просматривай'));
    expect(near).toHaveLength(1);
    expect(claude.hunts).toHaveLength(1);
    expect(near[0]!.a.turns).toBe(40);
    expect(near[0]!.a.prompt).toContain('№1 "src/more.ts"');
    expect(claude.asks.flatMap((x) => x.ids).filter((x) => near[0]!.ids.includes(x))).toEqual([]);
    for (const x of near[0]!.ids) expect(now.answers[x]!.verdict).toBe('yes');
  });
  it('файл не посмотрела — идёт обычный поиск', async () => {
    const claude = fake(say, { hunt: (id) => clean(id) });
    const { e, id, dir } = await begin(claude);
    commit(dir, { 'src/more.ts': NEW });
    await sec(e, id, 'changes');
    expect(claude.hunts.some((h) => h.a.prompt.includes('Весь продукт заново не просматривай'))).toBe(true);
    expect(claude.hunts.some((h) => !h.a.prompt.includes('Весь продукт заново не просматривай'))).toBe(true);
  });
  it('прежняя находка в неизменённом файле остаётся, хотя о ней промолчали', async () => {
    let round = 0;
    const claude = fake(say, { hunt: (id) => (round === 0 && id === 'Б3' ? flaw(id, 'неопасно') : seenAll(id)) });
    const { e, id, dir } = await begin(claude);
    const was = structuredClone((await e.view(id)).answers['Б3']!);
    expect(was.probe!.flaws).toHaveLength(1);
    round = 1;
    commit(dir, { 'src/more.ts': NEW });
    const now = await sec(e, id, 'changes');
    expect(now.answers['Б3']).toMatchObject({ verdict: was.verdict, probe: { flaws: [{ what: 'Не защищено Б3' }] } });
    expect(claude.hunts).toHaveLength(1);
  });
  it('опасное место в новом файле: о нём спрашивают, что бы ни сказал разбор', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id) });
    const { e, id, dir } = await begin(claude);
    commit(dir, { 'src/wipe.ts': "import { rm } from 'node:fs/promises';\nexport const wipe = (p: string) => rm(p, { recursive: true });\n" });
    const now = await sec(e, id, 'changes');
    expect(now.left).toBeNull();
    const b4 = claude.hunts.filter((h) => h.ids.includes('Б4'));
    expect(b4.length).toBeGreaterThan(0);
    expect(b4[0]!.a.prompt).toContain('"src/wipe.ts", удаление файла');
    expect(now.answers['Б4']!.probe!.map).toMatchObject({ left: 0 });
  });
  it('прерванное продолжается тем же способом', async () => {
    let broken = false;
    const claude = fake(say, { hunt: (id) => seenAll(id), failHunt: () => { if (broken) throw new RunnerError('limit', 'Лимит исчерпан'); } });
    const { e, id, dir } = await begin(claude);
    commit(dir, { 'src/more.ts': NEW });
    broken = true;
    const stopped = await sec(e, id, 'changes');
    expect(stopped.left).toMatchObject({ stats: ['sec'], changes: true });
    broken = false;
    await e.api.resume(id, null); await e.idle();
    const now = await e.view(id);
    expect(now.left).toBeNull();
    expect(now.runs.at(-1)!.changes).toBe(true);
  });
  it('ответ по незакоммиченной работе узнаём, когда её закоммитили без правок', async () => {
    let round = 0;
    const claude = fake(say, { hunt: (id) => (id !== 'Б3' ? seenAll(id) : round === 0 ? flaw(id) : { ...seenAll(id), fixed: [{ n: 1, file: 'src/sum.ts', line: 2, quote: 'export const calm' }] }) });
    const { e, id, dir } = await begin(claude);
    await e.show(id, 'Б3');
    await e.start(id);
    round = 1;
    put(dir, { 'src/sum.ts': APP['src/sum.ts'].replace('export const quiet', 'export const calm') });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, BY, true);
    await e.idle();
    const was = structuredClone((await e.view(id)).answers['Б3']!);
    expect(was).toMatchObject({ verdict: 'yes', uncommitted: true });
    g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'готово');
    claude.hunts.splice(0); claude.asks.splice(0);
    const now = (await sec(e, id, 'changes')).answers['Б3']!;
    expect(now).toMatchObject({ verdict: 'yes', at: was.at });
    expect(now.uncommitted).toBeUndefined();
    expect([...claude.asks, ...claude.hunts].flatMap((x) => x.ids)).not.toContain('Б3');
  });
});

describe('правка для модели', () => {
  it('два источника, новый и удалённый файл; ответы по разным коммитам — одна правка от раннего', async () => {
    const claude = fake(say, { hunt: (id) => seenAll(id) });
    const [one, two] = [repo(APP), repo({ 'site/a.ts': 'export const a = 1;\n', 'site/old.ts': 'export const old = 1;\n' })];
    const e = await engine(claude);
    const id = await e.api.addHero(draft(one, { sources: [{ id: 'x', kind: 'folder', path: one, remote: null }, { id: 'y', kind: 'folder', path: two, remote: null }] }));
    await run(e, id);
    commit(one, { 'docs/first.md': 'Первая правка\n' });
    await run(e, id, 'changes');
    commit(two, { 'site/new.ts': 'export const fresh = 1;\n' });
    g(two, 'rm', '-q', 'site/old.ts'); g(two, 'commit', '-qm', 'убрал');
    claude.sifts.splice(0);
    expect((await e.api.changesOf(id, ['ui'], BY)).files).toBe(2);
    await run(e, id, 'changes');
    const text = claude.sifts[0]!.a.prompt;
    expect(text).toMatch(/> Файл \S*site\/new\.ts \(новый\)/);
    expect(text).toMatch(/> Файл \S*site\/old\.ts \(удалён\)/);
    // Первую правку уже разобрали: от неё отсчёт сдвинулся.
    expect(text).not.toContain('Первая правка');
  });
  it('слайды сравниваем по тексту, а не по файлу', async () => {
    const claude = fake((id) => ({ ...no(id), verdict: 'неизвестно' }));
    const dir = repo({ 'talk.pptx': pptx([{ title: 'Начало', text: ['Старые слова'] }]) });
    const e = await engine(claude);
    const id = await e.api.addHero(draft(dir, { type: 'deck' }));
    const { assessed } = kitOf('deck');
    await e.api.assess(id, [assessed[0]!], BY, true); await e.idle();
    commit(dir, { 'talk.pptx': pptx([{ title: 'Начало', text: ['Новые слова'] }]) });
    await e.api.assess(id, [assessed[0]!], BY, true, 'changes'); await e.idle();
    const text = claude.sifts.map((x) => x.a.prompt).join('\n');
    expect(text).toMatch(/> -.*Старые слова/);
    expect(text).toMatch(/> \+.*Новые слова/);
  });
});
