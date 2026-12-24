import { afterEach, describe, expect, it } from 'vitest';
import { kitOf } from '../src/core/checks.ts';
import { hit } from '../src/app/changes.ts';
import type { Material } from '../src/app/material.ts';
import type { HeroView, Only } from '../src/contract/state.ts';
import type { Answer, Flaw, Stat } from '../src/core/types.ts';
import { RunnerError, type Ask } from '../src/runners/types.ts';
import { APP, BY, clean, closeAll, draft, engine, fake, flaw, no, still, yes, type Fake, type Say } from './appWorld.ts';
import { commit, g, repo } from './helpers.ts';

/** Когда повторная оценка не вправе оставить прежний ответ, хотя правка на вид его не задела. */
afterEach(closeAll);
const say: Say = (id) => (id === 'И1' || id === 'И4' ? { ...no(id), verdict: 'неизвестно' } : yes(id));
const NEW = 'export const more = (a: number): number => a + 1;\n';
const NEAR = 'Весь продукт заново не просматривай';
const all = (id: string): Record<string, unknown> => ({ ...clean(id), seen: Array.from({ length: 20 }, (_, i) => i + 1) });
type E = Awaited<ReturnType<typeof engine>>;
const forget = (c: Fake): void => { for (const l of [c.asks, c.hunts, c.sifts]) l.splice(0); c.rechecks.splice(0); c.confirms.splice(0); };
const run = async (e: E, id: string, stat: Stat, only?: Only): Promise<HeroView> => { await e.api.assess(id, [stat], BY, true, only); await e.idle(); return structuredClone(await e.view(id)); };
const start = async (claude: Fake, stat: Stat, files: Record<string, string> = APP): Promise<{ e: E; id: string; dir: string; was: HeroView }> => {
  const dir = repo(files);
  const e = await engine(claude);
  const id = await e.api.addHero(draft(dir));
  const was = await run(e, id, stat);
  forget(claude);
  return { e, id, dir, was };
};
const asked = (c: Fake): string[] => [...c.asks, ...c.hunts].flatMap((x) => x.ids);
const breaks = (c: Fake, kind: Ask['kind'], times: () => boolean): void => { const ask = c.ask.bind(c); c.ask = async (a) => { if (a.kind === kind && times()) throw new RunnerError('failed', 'Связь оборвалась'); return ask(a); }; };

describe('поиск не закончен', () => {
  it('дыру переписали, а поиск оборвался — «да» из памяти не берём, прежний ответ ждёт «Продолжить»', async () => {
    let [bad, broken] = [true, false];
    const claude = fake(say, { hunt: (id) => (bad && id === 'Б3' ? { ...clean(id), outcome: 'нашёл', flaws: [{ what: 'Пароль в файле', harm: 'опасно', file: 'src/keep.ts', line: 1, quote: 'export const keep' }] } : all(id)), recheck: () => ({ ...still(1), file: 'src/keep.ts', line: 1, quote: 'export const keep' }) });
    breaks(claude, 'hunt', () => broken);
    const { e, id, dir, was } = await start(claude, 'sec', { ...APP, 'src/keep.ts': 'export const keep = (p: string): string => p;\n' });
    expect(was.answers['Б3']!.verdict).toBe('no');
    [bad, broken] = [false, true];
    commit(dir, { 'src/keep.ts': 'export const hold = (p: string): string => p;\n' });
    const now = await run(e, id, 'sec', 'changes');
    expect(now.answers['Б3']).toEqual(was.answers['Б3']);
    expect(now.left).toMatchObject({ stats: ['sec'], changes: true, why: expect.stringContaining('Связь оборвалась') as string });
    expect(now.left!.ask).toContain('Б3');
    broken = false;
    await e.api.resume(id, null); await e.idle();
    const last = await e.view(id);
    expect(last.left).toBeNull();
    expect(last.answers['Б3']!.verdict).toBe('yes');
  });
  it('нашла дыру, но досмотрела не всё — находка не теряется', async () => {
    let round = 0;
    const claude = fake(say, { hunt: (id) => (round === 1 && id === 'Б3' && claude.hunts.at(-1)!.a.prompt.includes(NEAR) ? { ...flaw(id), seen: [1] } : round === 1 && id === 'Б3' ? clean(id) : all(id)) });
    const { e, id, dir } = await start(claude, 'sec');
    round = 1;
    commit(dir, { 'src/a.ts': NEW, 'src/b.ts': NEW.replace('more', 'less') });
    const now = await run(e, id, 'sec', 'changes');
    expect(now.answers['Б3']).toMatchObject({ verdict: 'no', probe: { flaws: [{ what: 'Не защищено Б3' }] } });
  });
});

describe('после прерванного', () => {
  it('одну дыру закрыли, другую нашли, а третью не доказали — находку записываем, по кругу не ходим', async () => {
    const hole = (file: string, harm: string, quote: string): Record<string, unknown> => ({ what: `Дыра ${file}`, harm, file, line: 1, quote });
    let round = 0;
    const claude = fake(say, { hunt: (id) => (id !== 'Б3' ? all(id) : { ...all(id), outcome: 'нашёл', flaws: round === 0 ? [hole('src/keep.ts', 'опасно', 'export const keep')] : [hole('src/other.ts', 'неопасно', 'export const other'), hole('src/other.ts', 'неопасно', 'такой строки нет')] }), recheck: () => ({ ...still(1), file: 'src/keep.ts', line: 1, quote: 'export const keep' }) });
    const { e, id, dir, was } = await start(claude, 'sec', { ...APP, 'src/keep.ts': 'export const keep = 1;\n', 'src/other.ts': 'export const other = 1;\n' });
    expect(was.answers['Б3']!.verdict).toBe('no');
    round = 1;
    commit(dir, { 'src/keep.ts': 'export const hold = 1;\n' });
    const now = await run(e, id, 'sec', 'changes');
    expect(now.left).toBeNull();
    expect(now.answers['Б3']).toMatchObject({ verdict: 'almost', probe: { flaws: [{ file: 'src/other.ts' }] } });
  });
  it('пересчёт сорвался, потому что код изменился: модель та же, день оценки прежний', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir, was } = await start(claude, 'sec');
    commit(dir, { 'src/more.ts': NEW });
    const now = await run(e, id, 'sec', 'free');
    expect(now.left!.why).toContain('код изменился');
    expect(now.assessedAt).toBe(was.assessedAt);
    expect(await e.api.changesOf(id, ['sec'], BY)).toMatchObject({ block: null, files: 1 });
  });
  it('на проверку программы ответила модель, и ответ не годится — «бесплатно» не обещаем', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, was } = await start(claude, 'stk');
    const passed = kitOf('app').of('stk').find((k) => k.by === 'program' && was.answers[k.id]?.judge.by === 'model')!;
    const before = await e.api.changesOf(id, ['stk'], BY);
    (await e.view(id)).answers[passed.id]!.checkVersion = 0;
    expect((await e.api.changesOf(id, ['stk'], BY)).ask).toBe(before.ask + 1);
  });
  it('строка сдвинулась — номер у ответа после узкого поиска нынешний', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const far = `${'// прежнее\n'.repeat(12)}${APP['src/sum.ts']}`;
    const { e, id, dir } = await start(claude, 'sec', { ...APP, 'src/sum.ts': far });
    commit(dir, { 'src/sum.ts': `// новое\n${far}` });
    const now = await run(e, id, 'sec', 'changes');
    const lines = Object.values(now.answers).filter((a) => a.judge.by === 'model').flatMap((a) => a.evidence.map((x) => x.line));
    expect(claude.hunts.length).toBeGreaterThan(0);
    expect(claude.asks).toEqual([]);
    expect(new Set(lines)).toEqual(new Set([14]));
  });
});

describe('опасные места', () => {
  const RM = "import { rm } from 'node:fs/promises';\nexport const wipe = (p: string) => rm(p, { recursive: true });\n";
  it('место в шаблоне страницы попадает в список', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir } = await start(claude, 'sec', { ...APP, 'src/w.ts': RM });
    commit(dir, { 'src/more.ts': NEW, 'views/page.ejs': '<p><%- user.name %></p>\n' });
    const now = await run(e, id, 'sec', 'changes');
    expect(claude.hunts.filter((h) => h.ids.includes('Б4')).map((h) => h.a.prompt).join('\n')).toContain('"views/page.ejs"');
    expect(now.answers['Б4']!.probe!.map).toMatchObject({ total: 2, left: 0 });
  });
  it.each([['списка прежде не было', (h: HeroView): void => { delete h.answers['Б4']!.probe!.map; }], ['мест стало больше в неизменённом коде', (h: HeroView): void => { h.answers['Б4']!.probe!.map!.total = 0; }]])('%s — спрашиваем обо всех', async (_, spoil) => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir } = await start(claude, 'sec', { ...APP, 'src/w.ts': RM });
    spoil(await e.view(id));
    commit(dir, { 'src/more.ts': NEW });
    await run(e, id, 'sec', 'changes');
    expect(claude.hunts.filter((h) => h.ids.includes('Б4')).map((h) => h.a.prompt).join('\n')).toContain('"src/w.ts"');
  });
  it('мест нет — это тоже записано, и пересчёт бесплатный', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir, was } = await start(claude, 'sec');
    expect(was.answers['Б4']!.probe!.map).toMatchObject({ total: 0 });
    expect((await run(e, id, 'sec', 'free')).left).toBeNull();
    // Поиск только в изменённом эту запись не теряет.
    commit(dir, { 'src/more.ts': NEW });
    const now = await run(e, id, 'sec', 'changes');
    expect(now.answers['Б4']!.probe!.map).toMatchObject({ total: 0 });
    expect((await run(e, id, 'sec', 'free')).left).toBeNull();
  });
});

describe('разбор молчит', () => {
  it('обязательная проверка «не подходит»: новый код спрашиваем', async () => {
    const claude = fake((id) => (id === 'Б3' ? { ...yes(id), verdict: 'не подходит', why: 'Паролей нет' } : say(id, 1)), { hunt: (id) => all(id) });
    const { e, id, dir, was } = await start(claude, 'sec');
    expect(was.answers['Б3']!.verdict).toBe('na');
    commit(dir, { 'src/login.ts': NEW });
    await run(e, id, 'sec', 'changes');
    expect(claude.asks.flatMap((x) => x.ids)).toContain('Б3');
  });
  it('правила доступа в SQL — не код, но обязательные проверки ищут и в них', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir } = await start(claude, 'sec');
    commit(dir, { 'supabase/migrations/2.sql': 'drop policy own on notes;\n' });
    await run(e, id, 'sec', 'changes');
    const near = claude.hunts.filter((h) => h.a.prompt.includes(NEAR));
    expect(near.flatMap((h) => h.ids)).toContain('Б11');
    expect(near[0]!.a.prompt).toContain('№1 "supabase/migrations/2.sql"');
  });
  it('принятую находку, мелочь и сомнение тоже сверяем: их строка изменилась — ответ задет', async () => {
    const place: Flaw = { what: 'Пароль', harm: true, file: 'src/a.ts', line: 1, quote: 'save(password)' };
    const base: Answer = { id: 'И2', verdict: 'yes', why: '', evidence: [], judge: { by: 'model', runner: 'claude', model: 'x', effort: 'high' }, at: '', checkVersion: 2 };
    const probe = { was: 'yes' as const, outcome: 'clean' as const, places: [], flaws: [] };
    const m = { reader: { lines: async () => ['send(password)'] } } as unknown as Material;
    const touched = (a: Partial<Answer>): Promise<boolean> => hit(async () => ['save(password)'], m, ['src/a.ts'], { ...base, ...a });
    expect(await touched({ probe })).toBe(false);
    for (const more of [{ taken: [{ at: 0, flaw: place }] }, { minor: [place] }, { doubted: [place] }]) expect(await touched({ probe: { ...probe, ...more } }), JSON.stringify(more)).toBe(true);
    expect(await touched({ known: [place] })).toBe(true);
  });
  it('особый перенос строки в файле не прячет остаток правки', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir } = await start(claude, 'ui');
    commit(dir, { 'docs/a.md': 'тихо\u2028diff --git x\nГЛАВНОЕ\n', 'docs/b.md': 'тихо\rdiff --git y\nВТОРОЕ\n' });
    await run(e, id, 'ui', 'changes');
    const text = claude.sifts[0]!.a.prompt;
    expect(text).toContain('ГЛАВНОЕ');
    expect(text).toContain('ВТОРОЕ');
  });
  it('один обрыв связи разбор переживает', async () => {
    let n = 0;
    const claude = fake(say, { hunt: (id) => all(id) });
    breaks(claude, 'sift', () => (n += 1) === 1);
    const { e, id, dir } = await start(claude, 'ui');
    commit(dir, { 'docs/note.md': 'Заметка\n' });
    await run(e, id, 'ui', 'changes');
    expect(claude.sifts).toHaveLength(1);
    expect(asked(claude)).toEqual([]);
  });
  it('защиту добавили и убрали между ответами: правка от раннего её не покажет — поздний ответ спрашиваем', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir } = await start(claude, 'ui', { ...APP, 'docs/rule.md': 'Начало\n' });
    commit(dir, { 'docs/rule.md': 'Начало\nЗАЩИТА\n' });
    await run(e, id, 'arc');
    commit(dir, { 'docs/rule.md': 'Начало\nДругое\n' });
    forget(claude);
    await e.api.assess(id, ['ui', 'arc'], BY, true, 'changes'); await e.idle();
    expect(claude.sifts[0]!.a.prompt).not.toContain('ЗАЩИТА');
    expect(claude.sifts[0]!.ids.some((x) => x.startsWith('А'))).toBe(false);
    expect(asked(claude).some((x) => x.startsWith('А'))).toBe(true);
    expect(asked(claude).some((x) => x.startsWith('И'))).toBe(false);
  });
});

describe('код тот же', () => {
  it('прежнюю модель сменили, а второе мнение подтвердило её ответ — это теперь ответ нынешней', async () => {
    let round = 0;
    const claude = fake((id, n) => (id === 'И3' && round === 1 && n === 2 ? no(id) : say(id, n)), { hunt: (id) => all(id) });
    const { e, id } = await start(claude, 'ui');
    round = 1;
    const by = { ...BY, model: 'sonnet' };
    await e.api.assess(id, ['ui'], by, true); await e.idle();
    const now = (await e.view(id)).answers['И3']!;
    expect(claude.asks.filter((x) => x.ids.includes('И3'))).toHaveLength(2);
    expect(now).toMatchObject({ verdict: 'yes', second: expect.stringContaining('остался прежний') as string, judge: { asked: 'sonnet' } });
    expect(await e.api.changesOf(id, ['ui'], by)).toMatchObject({ block: null, files: 0, ask: 0 });
  });
  it.each([['Код не менялся', false], ['Изменения не задели', true]])('у характеристики без вопросов написано «%s»', async (note, edit) => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir } = await start(claude, 'ui');
    if (edit) commit(dir, { 'docs/note.md': 'Заметка\n' });
    await e.api.assess(id, ['ui'], BY, true, edit ? 'changes' : 'free');
    // Запись о запуске живая: после конца в ней последние слова.
    const { jobs } = await e.api.state();
    await e.idle();
    expect(jobs.flatMap((j) => j.stats.map((x) => x.note))).toEqual([note]);
  });
});

describe('код тот же, а ответ держался не только на нём', () => {
  it('поставили простую метку: причина названа, остальное сохранено, «бесплатно» больше не обещаем', async () => {
    const claude = fake(say, { hunt: (id) => all(id) });
    const { e, id, dir, was } = await start(claude, 'rel');
    g(dir, 'tag', 'v1.0');
    const before = await e.api.changesOf(id, ['rel'], BY);
    expect(before.files).toBe(0);
    const now = await run(e, id, 'rel', 'free');
    expect(asked(claude)).toEqual([]);
    expect(now.left).toMatchObject({ changes: true, why: expect.stringContaining('новый выпуск') as string });
    expect(now.left!.ask).toContain('Р2');
    expect(now.answers['Р2']).toEqual(was.answers['Р2']);
    expect((await e.api.changesOf(id, ['rel'], BY)).ask).toBeGreaterThan(before.ask);
    await e.api.resume(id, null); await e.idle();
    const last = await e.view(id);
    expect(last.left).toBeNull();
    expect(last.answers['Р2']!.tag).toBe('v1.0');
    expect(asked(claude)).toContain('Р2');
  });
});

it('источник — подпапка репозитория: размер правки виден до запуска', async () => {
  const claude = fake(say);
  const root = repo(Object.fromEntries(Object.entries(APP).map(([f, t]) => [`app/${f}`, t])));
  const e = await engine(claude);
  const id = await e.api.addHero(draft(`${root}/app`));
  await run(e, id, 'ui');
  commit(root, { 'app/src/big.ts': `export const x = 1; // ${'слово '.repeat(20)}\n`.repeat(1500) });
  expect((await e.api.changesOf(id, ['ui'], BY)).block).toBe('big');
});
