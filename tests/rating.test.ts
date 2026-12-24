import { afterEach, describe, expect, it } from 'vitest';
import { refuteSystemOf } from '../src/app/prompts.ts';
import type { HeroView } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { judge } from '../src/core/evidence.ts';
import { rankOf, STORY } from '../src/core/rank.ts';
import { APP, BY, closeAll, draft, engine, fake, yes, type Fake, type Say } from './appWorld.ts';
import { commit, repo } from './helpers.ts';

afterEach(closeAll);
/** Обязательная проверка и та, где ранения не бывает. */
const [MUST, FREE] = ['И8', 'И2'];
const ROWS = Array.from({ length: 8 }, (_, i) => `drop${i + 1}();`);
const FILES = { ...APP, 'src/list.ts': `${ROWS.join('\n')}\nexport const keep = 1;\n` };
type Row = Record<string, unknown>;
const place = (n: number, way: string | null, cost: string | null, more: Row = {}): Row => ({ what: `Место ${n}`, way, cost, story: 'Вы закрыли программу, и запись пропала.', named: null, file: 'src/list.ts', line: n, quote: ROWS[n - 1], ...more });
const only = (id: string, ...flaws: Row[]): Say => (x) => (x === id ? { outcome: 'нашёл', flaws } : {});
/** Ответ перепроверки: защита стоит в другой строке. */
const said = (way: string, cost: string, quote = 'export const keep') => (_t: string, n: number): Row => ({ n, way, cost, story: 'Вы увидели и пошли дальше.', why: 'Копия рядом', file: 'src/list.ts', line: null, quote });
interface World { f: Fake; dir: string; study: () => Promise<HeroView> }
async function world(more: Parameters<typeof fake>[1], say: Say = yes): Promise<World> {
  const f = fake(say, more);
  const dir = repo(FILES);
  const e = await engine(f);
  const id = await e.api.addHero(draft(dir));
  return { f, dir, study: async () => { await e.api.assess(id, ['ui'], BY, true); await e.idle(); return e.view(id); } };
}
const seconds = (f: Fake): number => f.asks.filter((x) => x.a.kind === 'second').length;

describe('важность спрашиваем у модели, а считает программа', () => {
  it.each([
    ['очередь работ пропадает после перезапуска', 'обычная работа', 'потеря', 'critical', 'no'],
    ['отказ начать запись никто не видит, запись потеряна', 'частый сбой', 'потеря', 'critical', 'no'],
    ['файл повредился ровно во время восстановления из копии', 'редкое стечение', 'потеря', 'important', 'almost'],
    ['устаревшая команда в правилах для агента', 'обычная работа', 'косметика', 'minor', 'yes'],
  ] as const)('%s', async (what, way, cost, rank, verdict) => {
    const w = await world({ hunt: only(FREE, place(1, way, cost, { what })), recheck: said(way, cost, ROWS[0]) });
    const a = (await w.study()).answers[FREE]!;
    expect(a.verdict).toBe(verdict);
    const [f] = [...a.probe!.flaws, ...a.probe!.minor ?? []];
    expect([rankOf(f!), f!.what]).toEqual([rank, what]);
    // Мелочь лежит отдельно: в задания и в счёт она не попадёт.
    expect(a.probe!.flaws).toHaveLength(rank === 'minor' ? 0 : 1);
  });
  it('нет ответа или сценария — переспросили; ответил — важность есть, промолчал снова — важно, а не мелочь', async () => {
    for (const gap of [{ way: null }, { cost: null }, { story: ' ' }]) for (const answers of [true, false]) {
      const w = await world({ hunt: (id, n) => only(FREE, place(1, 'обычная работа', 'косметика', answers && n > 1 ? {} : gap))(id, n) });
      const a = (await w.study()).answers[FREE]!;
      expect(w.f.hunts, JSON.stringify(gap)).toHaveLength(2);
      expect(w.f.hunts[1]!.a.prompt).toContain('Не хватает way, cost или story');
      if (answers) expect(a).toMatchObject({ verdict: 'yes', probe: { flaws: [], minor: [{ what: 'Место 1' }] } });
      else { expect(a).toMatchObject({ verdict: 'almost', probe: { flaws: [{ harm: false }] } }); expect(a.probe!.flaws[0]).not.toHaveProperty('grade'); }
    }
  });
  it('кто продолжает разговор, того переспрашиваем в нём же', async () => {
    let note = '';
    const w = await world({ hunt: only(FREE, place(1, null, 'помеха')), fix: (t, run) => { note = t; return { run, checks: [{ id: FREE, outcome: 'нашёл', places: [], fixed: [], why: '', flaws: [place(1, 'частый сбой', 'помеха')] }] }; } });
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'almost', probe: { flaws: [{ grade: { way: 'fault', cost: 'trouble' } }] } });
    expect([w.f.hunts.length, note.includes('Место 1')]).toEqual([1, true]);
  });
  it('длинный сценарий обрезан', async () => {
    const w = await world({ hunt: only(FREE, place(1, 'частый сбой', 'помеха', { story: 'а'.repeat(500) })) });
    expect((await w.study()).answers[FREE]!.probe!.flaws[0]!.grade!.story).toHaveLength(STORY);
  });
});

describe('занизить важность в одиночку нельзя', () => {
  it('мелочь обязательной проверки подтверждает отдельный запрос с цитатой; необязательной — не нужно', async () => {
    const small = [place(1, 'обычная работа', 'косметика')];
    const free = await world({ hunt: only(FREE, ...small) });
    expect((await free.study()).answers[FREE]!.verdict).toBe('yes');
    expect(free.f.rechecks).toHaveLength(0);
    const sure = await world({ hunt: only(MUST, ...small), recheck: said('обычная работа', 'косметика') });
    expect((await sure.study()).answers[MUST]).toMatchObject({ verdict: 'yes', probe: { minor: [{ recheck: { grade: { cost: 'cosmetic' } } }] } });
    expect(sure.f.rechecks).toHaveLength(1);
    for (const bad of [said('обычная работа', 'косметика', 'такой строки нет'), () => null, (t: string, n: number) => ({ ...said('', '')(t, n) })]) {
      const w = await world({ hunt: only(MUST, ...small), recheck: bad });
      expect((await w.study()).answers[MUST]).toMatchObject({ verdict: 'almost', probe: { flaws: [{ floor: 'important' }] } });
    }
  });
  it('перепроверка увидела потерю — критично и без защиты в цитате', async () => {
    const w = await world({ hunt: only(MUST, place(1, 'обычная работа', 'косметика')), recheck: said('обычная работа', 'потеря', ROWS[0]) });
    const h = await w.study();
    expect(h.answers[MUST]).toMatchObject({ verdict: 'no', probe: { flaws: [{ harm: true, loss: true }] } });
    expect(h.level.wounds).toContain(MUST);
  });
  it('названное потерей мелочью не станет и после новой оценки, даже если перепроверка согласна', async () => {
    let [way, cost] = ['редкое стечение', 'потеря'];
    const w = await world({ hunt: (id, n) => only(FREE, place(1, way, cost))(id, n), recheck: said('обычная работа', 'косметика') });
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'almost' });
    [way, cost] = ['обычная работа', 'косметика'];
    commit(w.dir, { 'src/list.ts': `// правка\n${FILES['src/list.ts']}` });
    const a = (await w.study()).answers[FREE]!;
    expect(a).toMatchObject({ verdict: 'almost', probe: { flaws: [{ loss: true, recheck: { grade: { cost: 'cosmetic' } } }] } });
    expect(rankOf(a.probe!.flaws[0]!)).toBe('important');
  });
  it('код прежний — решённая важность держится, сколько ни спрашивай', async () => {
    let cost = 'помеха';
    const w = await world({ hunt: (id, n) => only(FREE, place(1, 'обычная работа', cost))(id, n) });
    await w.study();
    cost = 'косметика';
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'almost', probe: { flaws: [{ grade: { cost: 'trouble' } }] } });
    expect(w.f.rechecks).toHaveLength(0);
  });
});

describe('потеря не прячется', () => {
  it('поиск назвал помехой, перепроверка — потерей: правка в стороне не снимает «критично», его спрашивают заново', async () => {
    const w = await world({ hunt: only(MUST, place(1, 'обычная работа', 'косметика')), recheck: said('обычная работа', 'потеря', ROWS[0]) });
    await w.study();
    commit(w.dir, { 'README.md': 'x' });
    const h = await w.study();
    expect(w.f.rechecks).toHaveLength(2);
    expect(h.answers[MUST]).toMatchObject({ verdict: 'no', probe: { flaws: [{ harm: true }] } });
    expect(h.level.wounds).toContain(MUST);
  });
  it('рядом с мелочью потеря с неточной цитатой или незаконченный поиск: переспросили, и «почти» не стало «да»', async () => {
    const small = place(1, 'обычная работа', 'косметика', { named: 1 });
    const lost = place(2, 'обычная работа', 'потеря', { quote: 'такой строки нет' });
    const almost: Say = (id) => (id === FREE ? { ...yes(id), verdict: 'почти', exceptions: ['раз'] } : yes(id));
    for (const reply of [{ outcome: 'нашёл', flaws: [small, lost] }, { outcome: 'не успел', flaws: [small] }]) for (const known of [false, true]) {
      let now: Row = known ? { outcome: 'нашёл', flaws: [small] } : reply;
      const w = await world({ hunt: (id) => (id === FREE ? now : {}) }, almost);
      if (known) { await w.study(); now = reply; }
      const before = w.f.hunts.length;
      const a = (await w.study()).answers[FREE]!;
      expect(w.f.hunts.length - before, String(reply.outcome)).toBe(2);
      expect(a.probe).toMatchObject({ outcome: 'skipped', minor: [{ what: 'Место 1' }], note: expect.stringMatching(/не успела|не подтвердила/) as string });
      if (!known) expect(a.verdict).toBe('almost');
    }
    // Досмотрел со второго раза — поиск закончен.
    const w = await world({ hunt: (id, n) => (id === FREE ? { outcome: n === 1 ? 'не успел' : 'нашёл', flaws: [small] } : {}) }, almost);
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'yes', probe: { outcome: 'clean' } });
  });
  it('было «почти» из-за помехи, теперь она мелочь, а поиск не закончен: «да» нет, сколько ни повторяй; досмотрел — есть', async () => {
    const small = place(1, 'обычная работа', 'косметика');
    const lost = place(2, 'обычная работа', 'потеря', { quote: 'такой строки нет' });
    for (const reply of [{ outcome: 'нашёл', flaws: [small, lost] }, { outcome: 'не успел', flaws: [small] }]) {
      let now: Row = { outcome: 'нашёл', flaws: [place(1, 'частый сбой', 'помеха')] };
      const w = await world({ hunt: (id) => (id === FREE ? now : {}), recheck: said('обычная работа', 'косметика') });
      expect((await w.study()).answers[FREE]!.verdict).toBe('almost');
      now = reply;
      for (const n of [1, 2]) {
        commit(w.dir, { 'src/list.ts': `${FILES['src/list.ts']}// ${n}\n` });
        expect((await w.study()).answers[FREE], `${reply.outcome}, ${n}`).toMatchObject({ verdict: 'almost', probe: { flaws: [], minor: [{ what: 'Место 1' }], note: expect.any(String) as string } });
      }
      now = { outcome: 'нашёл', flaws: [small] };
      expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'yes', probe: { outcome: 'clean' } });
    }
  });
  it('рядом с мелочью осталась важная, человек её принял: незаконченный поиск «да» не даёт и после этого', async () => {
    let now: Row = { outcome: 'нашёл', flaws: [place(1, 'частый сбой', 'помеха')] };
    const f = fake(yes, { hunt: (id) => (id === FREE ? now : {}), recheck: said('обычная работа', 'косметика') });
    const [dir, e] = [repo(FILES), await engine(f)];
    const id = await e.api.addHero(draft(dir));
    const study = async (): Promise<HeroView> => { await e.api.assess(id, ['ui'], BY, true); await e.idle(); return e.view(id); };
    await study();
    now = { outcome: 'не успел', flaws: [place(1, 'обычная работа', 'косметика'), place(5, 'частый сбой', 'помеха')] };
    commit(dir, { 'src/list.ts': `${FILES['src/list.ts']}// 1\n` });
    const a = (await study()).answers[FREE]!;
    expect(a).toMatchObject({ verdict: 'almost', probe: { flaws: [{ what: 'Место 5' }], minor: [{ what: 'Место 1' }] } });
    await e.api.acceptFlaw(id, FREE, a.probe!.flaws[0]!, 'meant', 'Так задумано');
    expect((await e.view(id)).answers[FREE]).toMatchObject({ verdict: 'almost', probe: { flaws: [], outcome: 'skipped' } });
  });
  it('сданную работу незаконченный поиск не засчитывает, даже если назвал принятое место', async () => {
    let now: Row = { outcome: 'нашёл', flaws: [place(1, 'частый сбой', 'помеха'), place(5, 'частый сбой', 'помеха')] };
    const [dir, e] = [repo(FILES), await engine(fake(yes, { hunt: (id) => (id === FREE ? now : {}) }))];
    const id = await e.api.addHero(draft(dir));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.acceptFlaw(id, FREE, (await e.view(id)).answers[FREE]!.probe!.flaws.find((x) => x.line === 5)!, 'meant', 'Так задумано');
    await e.show(id, FREE);
    await e.start(id);
    commit(dir, { 'src/list.ts': FILES['src/list.ts'].replace('drop1();', 'safeDrop(copy);') });
    now = { outcome: 'не успел', flaws: [place(5, 'частый сбой', 'помеха')], fixed: [{ n: 1, file: 'src/list.ts', line: 1, quote: 'safeDrop(copy);' }] };
    await e.check(id, null, BY, true);
    await e.idle();
    expect((await e.view(id)).quest).toMatchObject({ state: 'sent', reason: expect.stringContaining('Поискать исключения не вышло') as string });
  });
  it('рядом с помехой назвали потерю без верной цитаты: переспросили', async () => {
    const w = await world({ hunt: (id, n) => only(FREE, place(1, 'частый сбой', 'помеха'), place(2, 'обычная работа', 'потеря', n === 1 ? { quote: 'такой строки нет' } : {}))(id, n), recheck: said('обычная работа', 'потеря', ROWS[1]) });
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'no', probe: { flaws: expect.arrayContaining([expect.objectContaining({ what: 'Место 2', harm: true })]) as unknown[] } });
    expect(w.f.hunts).toHaveLength(2);
  });
  it('под «неизвестно» помним потерю, пока её строка на месте', async () => {
    let lost = false;
    const w = await world({ hunt: only(FREE, place(1, 'обычная работа', 'потеря')), recheck: said('обычная работа', 'потеря', ROWS[0]) }, (id) => (lost && id === FREE ? { ...yes(id), verdict: 'неизвестно' } : yes(id)));
    await w.study();
    lost = true;
    commit(w.dir, { 'src/list.ts': `${FILES['src/list.ts']}// 1\n` });
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'unknown', known: [{ what: 'Место 1' }] });
    commit(w.dir, { 'src/list.ts': 'export const keep = 1;\n' });
    const a = (await w.study()).answers[FREE]!;
    expect(a.verdict).toBe('unknown');
    expect(a).not.toHaveProperty('known');
  });
  it('ответ стал прямым «нет»: известная потеря остаётся критичным заданием, исправленная — нет', async () => {
    let bad = false;
    const w = await world({ hunt: only(FREE, place(1, 'обычная работа', 'потеря')), recheck: said('обычная работа', 'потеря', ROWS[0]) }, (id) => (bad && id === FREE ? { ...yes(id), verdict: 'нет' } : yes(id)));
    await w.study();
    bad = true;
    commit(w.dir, { 'README.md': 'x' });
    const h = await w.study();
    expect(h.answers[FREE]).toMatchObject({ verdict: 'no', known: [{ what: 'Место 1' }] });
    expect(h.quests.find((q) => q.key === FREE)).toMatchObject({ shelf: 'critical', story: 'Вы закрыли программу, и запись пропала.' });
    commit(w.dir, { 'src/list.ts': 'export const keep = 1;\n' });
    const later = await w.study();
    expect(later.answers[FREE]).not.toHaveProperty('known');
    expect(later.quests.find((q) => q.key === FREE)?.shelf ?? 'rest').toBe('rest');
  });
});

describe('мелочи и ответ', () => {
  const almost: Say = (id) => (id === FREE ? { ...yes(id), verdict: 'почти', exceptions: ['раз', 'два', 'три', 'четыре'] } : yes(id));
  const small = (n: number, named: number | null = n): Row => place(n, 'обычная работа', 'косметика', { named });
  it('первый ответ назвал четыре мелочи: «нет» не ставим, подтвердились все — «да»', async () => {
    const w = await world({ hunt: only(FREE, ...[1, 2, 3, 4].map((n) => small(n))) }, almost);
    const a = (await w.study()).answers[FREE]!;
    expect(a).toMatchObject({ verdict: 'yes', probe: { was: 'almost' } });
    expect(a.probe!.minor).toHaveLength(4);
    expect(w.f.hunts[0]!.a.prompt).toContain('> 4. четыре');
  });
  it('подтвердились не все — «да» не бывает; ни одного — прежнее «нет»', async () => {
    const some = await world({ hunt: only(FREE, ...[1, 2, 3].map((n) => small(n))) }, almost);
    expect((await some.study()).answers[FREE]!.verdict).toBe('almost');
    // Четыре мелочи, но номеров не назвали: о других ли местах речь, не узнать.
    const mute = await world({ hunt: only(FREE, ...[1, 2, 3, 4].map((n) => small(n, null))) }, almost);
    expect((await mute.study()).answers[FREE]!.verdict).toBe('no');
    const none = await world({}, almost);
    expect((await none.study()).answers[FREE]!.verdict).toBe('no');
  });
  it('следующая оценка мелочь помнит, даже если поиск о ней промолчал', async () => {
    let quiet = false;
    const w = await world({ hunt: (id, n) => (quiet ? {} : only(FREE, small(1))(id, n)) });
    await w.study();
    quiet = true;
    expect((await w.study()).answers[FREE]).toMatchObject({ verdict: 'yes', probe: { minor: [{ what: 'Место 1' }] } });
  });
  it('старая находка оказалась мелочью: ответ сдвинула важность, второе мнение не спрашиваем', async () => {
    let old = true;
    const w = await world({ hunt: (id, n) => only(FREE, place(1, old ? null : 'обычная работа', 'косметика'))(id, n), recheck: said('обычная работа', 'косметика') });
    expect((await w.study()).answers[FREE]!.verdict).toBe('almost');
    old = false;
    const h = await w.study();
    expect(h.answers[FREE]!.verdict).toBe('yes');
    // Место было важным — понижение подтвердил отдельный запрос.
    expect([w.f.rechecks.length, seconds(w.f)]).toEqual([1, 0]);
    expect(h.path.at(-1)?.items ?? h.changes.at(-1)!.items).toContainEqual(expect.objectContaining({ check: FREE, cause: 'rank' }));
  });
});

describe('где хватает одного исключения', () => {
  const strict = kitOf('app').get('М3')!;
  const reader = { lines: async () => ['const a = 1;'], commitDate: async () => null, urlAnswers: async () => false, writtenAt: async () => null };
  const ask = (hunted: boolean, exceptions: string[], check = strict) => judge({ id: check.id, verdict: 'almost', why: 'Почти', exceptions, evidence: [{ kind: 'quote', file: 'a.ts', line: 1, quote: 'const a = 1;', status: 'claimed' }] }, check, reader, {}, true, hunted);
  it('названное решает поиск, а без поиска ответ прежний', async () => {
    expect([(await ask(true, ['раз'])).verdict, (await ask(false, ['раз'])).verdict]).toEqual(['almost', 'no']);
    const { hunt: _, ...plain } = strict;
    expect((await ask(true, ['раз'], plain)).verdict).toBe('no');
    // Для «да» такого доказательства мало: искать незачем.
    expect((await ask(true, ['раз'], { ...strict, accepts: ['record'] })).verdict).toBe('no');
  });
});

it('у слайдов и документов свои слова о потере', () => {
  const [code, paper] = [refuteSystemOf({}), refuteSystemOf({ paper: true })];
  expect([code.includes('кончилось место'), code.includes('неверное решение')]).toEqual([true, false]);
  expect([paper.includes('кончилось место'), paper.includes('примут неверное решение')]).toEqual([false, true]);
});
