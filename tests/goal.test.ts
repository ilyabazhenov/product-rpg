import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, Quest, TaskView } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { divide } from '../src/core/goal.ts';
import type { Answer, Flaw } from '../src/core/types.ts';
import { BY, clean, closeAll, engine, fake, no, yes, type Fake, type Say } from './appWorld.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

const KIT = kitOf('app');
/** Проверка без ранения: одна неопасная находка оставляет её на «почти». */
const ID = 'И12';
const AT = '2026-12-20T10:00:00.000Z';
afterEach(closeAll);

const NOTE = 'removeNote(id);';
const TRASH = 'clearTrash();';
const WIPE = 'wipeFolder(folder);';
const files = { 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': `// заметки\n${NOTE}\n// корзина\n${TRASH}\n`, 'src/old.ts': `// папки\n${WIPE}\n` };
const place = (what: string, quote: string, file = 'src/a.ts', line = 2): Flaw => ({ what, harm: false, file, line, quote });
const PLACES = [place('Удаление заметки', NOTE), place('Очистка корзины', TRASH, 'src/a.ts', 4)];
const said = (list: Flaw[], fixed: { n: number; quote: string; file?: string }[] = []): Record<string, unknown> => ({
  outcome: list.length ? 'нашёл' : 'не нашёл', flaws: list.map((f) => ({ ...f, harm: 'неопасно' })), fixed: fixed.map((f) => ({ file: 'src/a.ts', line: null, ...f })),
});

interface World { d: string; f: Fake; id: string; q: string; go(): Promise<TaskView>; hero(): Promise<Hero['answers'][string]>; e: Awaited<ReturnType<typeof engine>> }
/** Задание с двумя местами, уже взятое. */
async function taken(hunt: Say, first: Say = yes, before: (d: string) => void = () => undefined, based = false, was: Answer['verdict'] = 'almost', near: Hero['answers'] = {}): Promise<World> {
  const [dir, d] = [tmp(), repo(files)];
  before(d);
  const a: Answer = { id: ID, verdict: was, why: 'Нашлись исключения: Удаление заметки; Очистка корзины.', evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(ID)!.version, probe: { outcome: 'found', was: 'yes', places: [], flaws: PLACES }, ...(based ? { base: { 'src-one': g(d, 'rev-parse', 'HEAD') } } : {}) };
  const h: Partial<Hero> = { version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }], createdAt: AT, assessedAt: AT, answers: { ...near, [ID]: a }, readers: ['claude'] };
  put(dir, { 'heroes/hero-one.json': JSON.stringify(h) });
  const f = fake(first, { hunt });
  const e = await engine(f, dir);
  const id = 'hero-one';
  const q = await e.api.showQuest(id, ID);
  await e.api.copyQuest(id, q);
  const view = async () => (await e.api.state()).heroes[0]!;
  return {
    d, f, id, q, e, hero: async () => (await view()).answers[ID]!,
    async go() {
      await e.api.checkQuest(id, q, null, BY, false);
      await e.idle();
      return (await view()).tasks.find((t) => t.id === q)!;
    },
  };
}
const FIXED = `// заметки\nif (await sure()) dropNote(id);\n// корзина\nif (await sure()) emptyTrash();\n`;
const BOTH = [{ n: 1, quote: 'if (await sure()) dropNote(id);' }, { n: 2, quote: 'if (await sure()) emptyTrash();' }];

describe('цель задания не сдвигается', () => {
  it('места исправлены, а новое было и раньше — работа принята, ответ не «да», по новому есть отдельное задание', async () => {
    const t = await taken(() => said([place('Удаление папки', WIPE, 'src/old.ts')], BOTH));
    commit(t.d, { 'src/a.ts': FIXED });
    const q = await t.go();
    expect(q).toMatchObject({ state: 'done', others: 1 });
    expect(await t.hero()).toMatchObject({ verdict: 'almost', probe: { flaws: [{ file: 'src/old.ts' }] } });
    expect((await t.e.api.state()).heroes[0]!.runs.at(-1)).toMatchObject({ reason: 'recheck', quest: { id: q.id, title: q.plan.title }, end: { how: 'accepted' } });
    const next = await t.e.api.showQuest(t.id, ID);
    expect(next).not.toBe(t.q);
    const text = (await t.e.api.state()).heroes[0]!.tasks.find((x) => x.id === next)!.text;
    expect(text).toContain('src/old.ts:2');
    expect(text).not.toContain('Удаление заметки');
  });
  it('новое место появилось вместе с правкой — задание не засчитано, и названо почему', async () => {
    const t = await taken(() => ({ ...said([], BOTH), outcome: 'нашёл', flaws: [{ ...place('Стирает черновики', 'dropDrafts();', 'src/a.ts', 5), harm: 'опасно' }] }));
    commit(t.d, { 'src/a.ts': `${FIXED}dropDrafts();\n` });
    const q = await t.go();
    expect(q.state).toBe('failed');
    expect(q.reason).toContain('Исправлено мест из задания: 2 из 2');
    expect(q.reason).toContain('Появилось вместе с правкой: Стирает черновики — src/a.ts:5');
    expect(q.left![ID]).toHaveLength(1);
  });
  it('правка принесла важное — работа принята, и об этом сказано; критичное не прощаем', async () => {
    const fresh = (cost: string): Record<string, unknown> => { const s = said([place('Стирает черновики', 'dropDrafts();', 'src/a.ts', 5)], BOTH); return { ...s, flaws: (s.flaws as object[]).map((f) => ({ ...f, way: 'обычная работа', cost, story: 'Нажал и увидел' })) }; };
    const t = await taken(() => fresh('помеха'));
    commit(t.d, { 'src/a.ts': `${FIXED}dropDrafts();\n` });
    const q = await t.go();
    expect(q).toMatchObject({ state: 'done', others: 1 });
    expect(q.reason).toBe('Появилось вместе с правкой, но заданию не мешает: Стирает черновики — src/a.ts:5.');
    const bad = await taken(() => fresh('потеря'));
    commit(bad.d, { 'src/a.ts': `${FIXED}dropDrafts();\n` });
    const b = await bad.go();
    expect([b.state, b.reason]).toEqual(['failed', expect.stringContaining('Появилось вместе с правкой: Стирает черновики') as string]);
  });
  it('одно место осталось — вернули с ним, а новое давнее в причину и в текст не попало', async () => {
    const t = await taken(() => said([PLACES[1]!, place('Удаление папки', WIPE, 'src/old.ts')], [BOTH[0]!]));
    commit(t.d, { 'src/a.ts': `// заметки\nif (await sure()) dropNote(id);\n// корзина\n${TRASH}\n` });
    const q = await t.go();
    expect(q.state).toBe('failed');
    expect(q.reason).toMatch(/1 из 2\. Осталось: Очистка корзины — src\/a\.ts:4\. Другие нарушения, которые были и раньше, заданию не мешают: 1\./);
    expect(q.left![ID]!.map((f) => f.what)).toEqual(['Очистка корзины']);
    expect(q.places![ID]).toHaveLength(2);
  });
  it('уровень вырос, а задание не засчитано — сцена об этом знает; засчитали — пометки нет', async () => {
    const scenes = async (t: World) => (await t.e.api.state()).heroes[0]!.scenes;
    // Уровень есть, только когда ответов хватает: две соседние проверки пройдены, прочие продукту не подходят.
    const rest = Object.fromEntries(KIT.of(KIT.get(ID)!.stat).filter((c) => c.id !== ID).map((c, i): [string, Answer] => [c.id, { id: c.id, verdict: i < 2 ? 'yes' : 'na', why: '', evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: c.version }]));
    const t = await taken(() => said([PLACES[1]!], [BOTH[0]!]), yes, undefined, false, 'no', rest);
    commit(t.d, { 'src/a.ts': `// заметки\nif (await sure()) dropNote(id);\n// корзина\n${TRASH}\n` });
    expect((await t.go()).state).toBe('failed');
    expect(await scenes(t)).toMatchObject([{ refused: true }]);
    const ok = await taken(() => said([], BOTH), yes, undefined, false, 'no', rest);
    commit(ok.d, { 'src/a.ts': FIXED });
    expect((await ok.go()).state).toBe('done');
    expect(await scenes(ok)).toHaveLength(1);
    expect((await scenes(ok))[0]!.refused).toBeUndefined();
  });
  it('строку переписали, а модель о месте промолчала — не засчитываем и говорим, что не спросилось', async () => {
    const t = await taken(() => said([place('Удаление папки', WIPE, 'src/old.ts')]));
    commit(t.d, { 'src/a.ts': '// заметки\nremove(id);\n// корзина\nclean();\n' });
    const q = await t.go();
    expect(q).toMatchObject({ state: 'sent', reason: expect.stringContaining('не сказала, исправлены ли места') as string });
    // Переспросили прямо об этих местах.
    expect(t.f.hunts).toHaveLength(2);
    expect(t.f.hunts[1]!.a.prompt).toContain('Не сказано, исправлены ли места задания: №1, №2');
    expect((await t.hero()).at).toBe(AT);
  });
  it('первый ответ «нет» — о местах всё равно спросили, работа принята, а ответ лучше не стал', async () => {
    const t = await taken(() => said([place('Удаление папки', WIPE, 'src/old.ts')], BOTH), no);
    commit(t.d, { 'src/a.ts': FIXED });
    expect(await t.go()).toMatchObject({ state: 'done', others: 1 });
    expect(t.f.hunts[0]!.a.prompt).toContain('Этот ответ не опровергай');
    expect((await t.hero()).verdict).toBe('no');
  });
  it('«нет» без единого места — нужна сама проверка, как и раньше', async () => {
    const t = await taken(() => said([], BOTH), no);
    commit(t.d, { 'src/a.ts': FIXED });
    expect((await t.go()).state).toBe('failed');
  });
  it('в папке уже лежала чужая незакоммиченная работа — за неё задание не отвечает', async () => {
    const t = await taken(() => said([place('Чужое удаление', 'dropAll();', 'src/other.ts')], BOTH), yes, (d) => put(d, { 'src/other.ts': '// другое задание\ndropAll();\n' }));
    put(t.d, { 'src/a.ts': FIXED });
    expect(await t.go()).toMatchObject({ state: 'done', others: 1 });
  });
  it('всё исправлено и другого нет — просто «да»', async () => {
    const t = await taken(() => said([], BOTH));
    commit(t.d, { 'src/a.ts': FIXED });
    const q = await t.go();
    expect(q.state).toBe('done');
    expect(q.others).toBeUndefined();
    expect((await t.hero()).verdict).toBe('yes');
  });
  it('открыли ещё раз после неудачи — сломанное правкой не прощаем', async () => {
    const t = await taken(() => ({ ...said([], BOTH), outcome: 'нашёл', flaws: [{ ...place('Стирает черновики', 'dropDrafts();', 'src/a.ts', 5), harm: 'опасно' }] }));
    commit(t.d, { 'src/a.ts': `${FIXED}dropDrafts();\n` });
    expect((await t.go()).state).toBe('failed');
    await t.e.api.startQuest(t.id, t.q);
    const q = await t.go();
    expect(q.state).toBe('failed');
    expect(q.reason).toContain('Появилось вместе с правкой: Стирает черновики');
  });
  describe('исправили в файле, которого ответ не цитирует', () => {
    const GUARD = 'export const confirmFirst = true;';
    const fixed = (): Record<string, unknown> => said([], [{ n: 1, quote: GUARD, file: 'src/old.ts' }, { n: 2, quote: GUARD, file: 'src/old.ts' }]);
    it('второе мнение не согласилось — остались и прежний ответ, и места задания', async () => {
      const t = await taken(fixed, (id, n) => (n === 1 ? yes(id) : { ...yes(id), verdict: 'почти', exceptions: ['Удаление заметки'] }), undefined, true);
      commit(t.d, { 'src/old.ts': `${GUARD}\n` });
      const q = await t.go();
      expect(q).toMatchObject({ state: 'failed', left: { [ID]: PLACES } });
      expect(q.reason).toContain('второе мнение новый не подтвердило');
      expect(q.others).toBeUndefined();
    });
    it('второе мнение сорвалось — это наш сбой, а не итог', async () => {
      const t = await taken(fixed, yes, undefined, true);
      const ask = t.f.ask.bind(t.f);
      t.f.ask = async (a) => { if (a.kind === 'second') throw new Error('обрыв'); return ask(a); };
      commit(t.d, { 'src/old.ts': `${GUARD}\n` });
      expect(await t.go()).toMatchObject({ state: 'sent', reason: 'обрыв' });
      expect((await t.hero()).verdict).toBe('almost');
    });
  });
  it('места помнятся после перезапуска, испорченный список не роняет задание', async () => {
    const t = await taken(clean);
    const dir = t.e.dir;
    await t.e.idle();
    await closeAll();
    const again = await engine(fake(yes), dir);
    expect((await again.api.state()).heroes[0]!.tasks[0]!.places![ID]).toHaveLength(2);
    await closeAll();
    const path = join(dir, 'heroes', 'hero-one.json');
    const { readFileSync } = await import('node:fs');
    const h = JSON.parse(readFileSync(path, 'utf8')) as Hero;
    h.tasks[0]!.places = { [ID]: [{ what: 1 }] } as unknown as Quest['places'];
    put(dir, { 'heroes/hero-one.json': JSON.stringify(h) });
    const last = await engine(fake(yes), dir);
    expect((await last.api.state()).heroes[0]!.tasks[0]).toMatchObject({ state: 'sent' });
    expect((await last.api.state()).heroes[0]!.tasks[0]!.places).toBeUndefined();
  });
});

it('деление находок: сомнение — против задания', () => {
  const [a, b] = PLACES as [Flaw, Flaw];
  const [x, y] = [place('Новое', 'x();', 'src/x.ts'), place('Давнее', 'y();', 'src/y.ts')];
  expect(divide([a, b], [1], [{ ...b, line: 9 }, x, y], new Set([y]))).toEqual({ left: [{ ...b, line: 9 }], broke: [x], brought: [], others: [y], small: [] });
  // Строки уже нет, но исправленным место никто не назвал.
  expect(divide([a, b], [1], [y], new Set([y])).left).toEqual([b]);
  // Место на месте, но оказалось мелочью: сдаче оно не мешает.
  expect(divide([a, b], [1], [y], new Set([y]), [{ ...b, line: 9 }])).toEqual({ left: [], broke: [], brought: [], others: [y], small: [b] });
});
