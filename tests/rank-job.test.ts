import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../src/app/context.ts';
import { startRank } from '../src/app/rank.ts';
import { KEPT } from '../src/app/recheck.ts';
import type { Hero, HeroView } from '../src/contract/state.ts';
import { regraded } from '../src/core/accepted.ts';
import { NOTES } from '../src/core/cause.ts';
import { kitOf } from '../src/core/checks.ts';
import { gradeOf, rankOf } from '../src/core/rank.ts';
import type { Answer, Answers, Flaw, Verdict } from '../src/core/types.ts';
import { RunnerError } from '../src/runners/types.ts';
import { toolsOf } from '../src/mcp/tools.ts';
import { BY, closeAll, engine, fake, until, yes, type Fake } from './appWorld.ts';
import { commit, put, repo, tmp } from './helpers.ts';

afterEach(closeAll);
const KIT = kitOf('app');
const AT = '2026-12-20T10:00:00.000Z';
const [MUST, FREE, WIDE] = ['И8', 'И2', 'И12'];
const ROWS = Array.from({ length: 45 }, (_, i) => `step${i + 1}();`);
const CODE = `${ROWS.join('\n')}\nexport const keep = 1;\n`;
/** Находка прежней версии: опасно или нет, и больше ничего. */
const old = (line: number, harm = false): Flaw => ({ what: `Место ${line}`, harm, file: 'src/a.ts', line, quote: ROWS[line - 1]!, near: { rows: [ROWS[line - 1]!], up: null, down: null } });
const quote = { kind: 'quote', file: 'src/a.ts', line: 46, quote: 'export const keep', status: 'verified' } as const;
const said = (id: string, verdict: Verdict, flaws: Flaw[], more: Partial<Answer> = {}, first = true): Answers => ({
  [id]: { id, verdict, why: `Нашлись исключения: ${flaws.map((f) => f.what).join('; ')}.`, evidence: [quote], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version, base: { 'src-one': 'a'.repeat(40) },
    probe: { outcome: 'found', was: 'yes', places: ['src/a.ts: шаги'], flaws, ...(first ? { first: { why: `Есть ${id}`, evidence: [quote], named: 0 } } : {}) }, ...more },
});
interface World { f: Fake; dir: string; code: string; view: () => Promise<HeroView>; ask: () => Promise<HeroView>; e: Awaited<ReturnType<typeof engine>> }
async function world(answers: Answers, more: Parameters<typeof fake>[1] = {}, own: Partial<Hero> = {}): Promise<World> {
  const [dir, code, f] = [tmp(), repo({ 'src/a.ts': CODE }), fake(yes, more)];
  const hero = {
    version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'src-one', kind: 'folder', path: code, remote: null }], createdAt: AT, assessedAt: AT, answers, readers: ['claude'],
    runs: [{ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['ui'], input: 0, output: 0, usd: null }], ...own,
  };
  put(dir, { 'heroes/hero-one.json': JSON.stringify(hero), 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false }) });
  const e = await engine(f, dir);
  const view = (): Promise<HeroView> => e.view('hero-one');
  return { f, dir, code, e, view, ask: async () => { await e.api.rankFlaws('hero-one'); await e.idle(); return view(); } };
}
/** Ответ о важности: по словам находки. Цитата — защита в другой строке. */
const says = (way: string, cost: string, more: Record<string, unknown> = {}) => (_: string, n: number): Record<string, unknown> => ({ n, way, cost, story: 'Вы закрыли окно и увидели это.', why: 'Рядом копия', file: 'src/a.ts', line: 46, quote: 'export const keep', ...more });
const small = says('обычная работа', 'косметика');
const trouble = says('частый сбой', 'помеха');

describe('«Узнать важность»', () => {
  it('мелочи подтвердил второй запрос: ответ сдвинулся с причиной, а дата, код и судья прежние; запуск записан', async () => {
    const rest = Object.assign({}, ...KIT.checks.map((c) => { const { [c.id]: a } = said(c.id, 'yes', []); const { probe: _, ...bare } = a!; return { [c.id]: { ...bare, why: 'Есть' } }; })) as Answers;
    const w = await world({ ...rest, ...said(FREE, 'almost', [old(1), old(2)]) }, { recheck: small });
    expect((await w.view()).unranked).toEqual({ flaws: 2, blank: 2, asks: 2, gone: 0, note: null });
    expect(w.f.rechecks).toHaveLength(0);
    const h = await w.ask();
    expect(w.f.rechecks).toHaveLength(2);
    expect([w.f.asks.length, w.f.hunts.length]).toEqual([0, 0]);
    expect(h.answers[FREE]).toMatchObject({ verdict: 'yes', at: AT, base: { 'src-one': 'a'.repeat(40) }, judge: { model: 'opus' }, probe: { flaws: [], minor: [{ line: 1 }, { line: 2 }] } });
    expect(h.unranked).toBeNull();
    expect(h.assessedAt).toBe(AT);
    const step = { note: NOTES.rank, items: [{ check: FREE, from: 'almost', to: 'yes', cause: 'rank' }] };
    expect([h.changes.at(-1), h.path.at(-1)]).toMatchObject([step, step]);
    // Работы не было: прогрессом это не считаем.
    expect(h.path.at(-1)!.items.some((x) => x.own)).toBe(false);
    expect(h.runs.at(-1)).toMatchObject({ reason: 'rank', stats: [], kinds: { danger: { asks: 2 } }, end: { how: 'done' } });
  });
  it('понижение без верной цитаты не засчитано, но важность известна: второй раз о ней не спрашиваем', async () => {
    const w = await world(said(MUST, 'no', [old(1, true)]), { recheck: says('обычная работа', 'косметика', { quote: 'такой строки нет' }) });
    const h = await w.ask();
    expect(h.answers[MUST]).toMatchObject({ verdict: 'no', probe: { flaws: [{ harm: true, floor: 'critical', recheck: { harm: true, why: KEPT } }] } });
    expect(h.level.wounds).toContain(MUST);
    expect(h.unranked).toBeNull();
    await expect(w.e.api.rankFlaws('hero-one')).rejects.toThrow('уже известна');
  });
  it('старое «опасно» и значило потерю: ниже важного не опускается, даже если оба запуска назвали мелочью', async () => {
    const w = await world(said(MUST, 'no', [old(1, true)]), { recheck: small });
    const h = await w.ask();
    expect(h.answers[MUST]).toMatchObject({ verdict: 'almost', probe: { flaws: [{ harm: false, loss: true }] } });
    expect(rankOf(h.answers[MUST]!.probe!.flaws[0]!)).toBe('important');
  });
  it('41 находка: запросов не больше обещанного, даже когда каждый первый ответ не по форме', async () => {
    const all = (): Answers => said(WIDE, 'no', Array.from({ length: 41 }, (_, i) => old(i + 1)).slice(0, 40));
    const list = { ...all(), ...said(FREE, 'almost', [old(41)]) };
    for (const broken of [false, true]) {
      const w = await world(list, { recheck: small, ...(broken ? { failRecheck: (n) => { if (n % 2) throw new RunnerError('format', 'Не по форме'); } } : {}) });
      expect((await w.view()).unranked).toMatchObject({ flaws: 41, asks: 10 });
      const h = await w.ask();
      expect(w.f.rechecks.length).toBeLessThanOrEqual(10);
      if (!broken) { expect(w.f.rechecks).toHaveLength(10); expect(h.unranked).toBeNull(); expect(h.answers[WIDE]!.probe!.minor).toHaveLength(40); }
      // Подтвердить понижение было уже нечем: такие находки остались важными и ждут следующего раза.
      else { expect(h.unranked!.flaws).toBeGreaterThan(0); expect(h.unranked!.note).toContain('не обо всех'); }
    }
  });
  it('сбой порции не стирает другие, второй раз спрашиваем только оставшееся', async () => {
    let asked = 0;
    const w = await world(said(WIDE, 'no', Array.from({ length: 15 }, (_, i) => old(i + 1))), { recheck: trouble, failRecheck: () => { asked += 1; if (asked === 2) throw new RunnerError('failed', 'Обрыв связи'); } });
    let h = await w.ask();
    const left = h.unranked!;
    expect([5, 10]).toContain(left.flaws);
    expect(left).toMatchObject({ asks: 2, note: expect.stringContaining('Обрыв связи') as string });
    expect(h.answers[WIDE]!.probe!.flaws.filter((f) => gradeOf(f))).toHaveLength(15 - left.flaws);
    const before = w.f.rechecks.length;
    h = await w.ask();
    expect(w.f.rechecks.slice(before).map((a) => a.prompt.match(/^Находка \d+\. /gm)!.length)).toEqual([left.flaws]);
    expect(h.unranked).toBeNull();
  });
  it('кончился лимит — остальных не спрашиваем', async () => {
    const w = await world(said(WIDE, 'no', Array.from({ length: 40 }, (_, i) => old(i + 1))), { failRecheck: () => { throw new RunnerError('limit', 'Лимит до вечера'); } });
    const h = await w.ask();
    expect(w.f.rechecks.length).toBeLessThan(4);
    expect(h.unranked).toMatchObject({ flaws: 40, note: expect.stringContaining('Лимит') as string });
    expect(h.runs.at(-1)).toMatchObject({ end: { how: 'failed', why: 'Лимит до вечера' } });
    expect(h.answers[WIDE]!.verdict).toBe('no');
  });
  it('строки в коде больше нет — о ней не спрашиваем и говорим об этом', async () => {
    const w = await world(said(FREE, 'almost', [old(1), old(2)]), { recheck: trouble });
    commit(w.code, { 'src/a.ts': CODE.replace('step1();\n', '') });
    let h = await w.ask();
    expect(w.f.rechecks.map((a) => a.prompt.match(/^Находка \d+\. /gm)!.length)).toEqual([1]);
    expect(w.f.rechecks[0]!.prompt).toContain('> src/a.ts:1\n> step2();');
    // Ответ дан по прежнему коду: и строка в нём прежняя.
    expect(h.answers[FREE]!.probe!.flaws).toMatchObject([{ line: 1 }, { line: 2, grade: { way: 'fault', cost: 'trouble' } }]);
    expect(h.answers[FREE]!.probe!.flaws[0]).not.toHaveProperty('grade');
    expect(h.unranked).toMatchObject({ flaws: 0, asks: 0, gone: 1 });
    await expect(w.e.api.rankFlaws('hero-one')).rejects.toThrow('уже известна');
    h = await w.view();
    expect(h.answers[FREE]!.verdict).toBe('almost');
  });
  it('нет ответа на вопрос или сценария — находка остаётся важной и ждёт', async () => {
    for (const gap of [{ way: null }, { cost: null }, { story: ' ' }]) {
      const w = await world(said(FREE, 'almost', [old(1)]), { recheck: says('обычная работа', 'косметика', gap) });
      expect(await w.ask(), JSON.stringify(gap)).toMatchObject({ unranked: { flaws: 1 }, answers: { [FREE]: { verdict: 'almost' } } });
    }
  });
  it('новое «критично» проверяет второй запрос; подтвердил — «нет»', async () => {
    const w = await world(said(MUST, 'almost', [old(1)]), { recheck: says('обычная работа', 'потеря', { line: 1, quote: ROWS[0] }) });
    const h = await w.ask();
    expect(w.f.rechecks).toHaveLength(2);
    expect(h.answers[MUST]).toMatchObject({ verdict: 'no', probe: { flaws: [{ harm: true, recheck: { harm: true } }] } });
    expect(h.level.wounds).toContain(MUST);
  });
  it('важность известна, а «критично» не подтверждали: один запрос, и второй раз не спрашиваем, чем бы он ни кончился', async () => {
    const raw: Flaw = { ...old(1, true), grade: { way: 'work', cost: 'loss', story: 'Стёр запись', v: 1 } };
    for (const [recheck, end] of [[says('обычная работа', 'потеря', { line: 1, quote: ROWS[0] }), 'Рядом копия'], [says('обычная работа', 'косметика', { quote: 'такой строки нет' }), KEPT]] as const) {
      const w = await world(said(FREE, 'no', [raw]), { recheck });
      expect((await w.view()).unranked).toMatchObject({ flaws: 1, blank: 0 });
      const h = await w.ask();
      expect(w.f.rechecks).toHaveLength(1);
      expect(h.answers[FREE]).toMatchObject({ verdict: 'no', probe: { flaws: [{ harm: true, grade: { cost: 'loss' }, recheck: { harm: true, why: end } }] } });
      expect(h.unranked).toBeNull();
    }
    const w = await world(said(FREE, 'no', [raw]), { failRecheck: () => { throw new RunnerError('failed', 'Обрыв связи'); } });
    const h = await w.ask();
    expect(h.unranked).toMatchObject({ flaws: 1, note: expect.stringContaining('Обрыв связи') as string });
    expect(h.answers[FREE]!.probe!.flaws[0]).not.toHaveProperty('recheck');
  });
  it('слово человека остаётся за ним, а важность узнаём под ним; принятая находка принята и дальше', async () => {
    const mine = said(FREE, 'almost', [old(1)])[FREE]!;
    const accepted = [{ check: MUST, version: KIT.get(MUST)!.version, flaw: old(2), kind: 'meant' as const, why: 'Так задумано', at: AT }];
    const w = await world({ [FREE]: { ...mine, verdict: 'na', why: 'Не нужно', judge: { by: 'user' }, before: mine }, ...said(MUST, 'almost', [old(1)], { probe: { ...said(MUST, 'almost', [old(1)])[MUST]!.probe!, taken: [{ at: 1, flaw: old(2) }], full: { verdict: 'almost', why: 'Нашлись исключения: раз; два.', evidence: [quote] } } }) }, { recheck: trouble }, { accepted });
    const h = await w.ask();
    expect(h.answers[FREE]).toMatchObject({ verdict: 'na', judge: { by: 'user' }, before: { probe: { flaws: [{ grade: { cost: 'trouble' } }] } } });
    expect(h.answers[MUST]!.probe).toMatchObject({ flaws: [{ line: 1, grade: { cost: 'trouble' } }], taken: [{ flaw: { line: 2 } }] });
  });
});

describe('когда не начинаем', () => {
  it('без прежнего согласия код никто не читает', async () => {
    const w = await world(said(FREE, 'almost', [old(1)]), { recheck: small }, { readers: [] });
    await expect(w.e.api.rankFlaws('hero-one')).rejects.toThrow('Нужно ваше согласие');
    await w.e.idle();
    expect(w.f.rechecks).toHaveLength(0);
  });
  it('герой занят, а сданное агентом ждёт проверки', async () => {
    let open = (): void => undefined;
    const gate = new Promise<void>((r) => { open = r; });
    const w = await world(said(FREE, 'almost', [old(1)]), { recheck: trouble, wait: () => gate });
    await w.e.api.rankFlaws('hero-one');
    await until(async () => w.f.rechecks.length > 0);
    await expect(w.e.api.rankFlaws('hero-one')).rejects.toThrow('сейчас занят');
    open();
    await w.e.idle();
    const h = {} as Hero;
    expect(() => startRank({ queue: [{ h }] } as unknown as Ctx, h)).toThrow('ждёт очереди');
  });
  it('остановили посреди работы: ответы прежние, спросить можно снова', async () => {
    let open = (): void => undefined;
    const gate = new Promise<void>((r) => { open = r; });
    const w = await world(said(FREE, 'almost', [old(1)]), { recheck: small, wait: () => gate });
    await w.e.api.rankFlaws('hero-one');
    await until(async () => w.f.rechecks.length > 0);
    await w.e.api.stop((await w.e.api.state()).jobs[0]!.id);
    open();
    await w.e.idle();
    expect(await w.view()).toMatchObject({ unranked: { flaws: 1, note: null }, answers: { [FREE]: { verdict: 'almost' } } });
    expect(JSON.parse(readFileSync(join(w.dir, 'heroes/hero-one.json'), 'utf8'))).toMatchObject({ answers: { [FREE]: { verdict: 'almost' } } });
  });
  it('у агента такого инструмента нет', () => {
    expect(toolsOf('ru').map((t) => t.name).sort()).toEqual(['dispute_finding', 'get_hero', 'get_task', 'list_heroes', 'list_tasks', 'submit_task', 'take_task']);
  });
});

describe('ответ прежней версии, где не сохранено, каким он был до поиска', () => {
  const minor = (f: Flaw): Flaw => ({ ...f, harm: false, grade: { way: 'work', cost: 'cosmetic', story: 'Увидели', v: 1 } });
  const go = (evidence: Answer['evidence'], was: Verdict): Answer => { const a = said(FREE, 'almost', [old(1)], { evidence }, false)[FREE]!; return regraded({ ...a, probe: { ...a.probe!, was } }, minor, KIT.get(FREE)!); };
  it('остались мелочи: «да» только с доказательством первого ответа, иначе «неизвестно»', () => {
    const own = { kind: 'quote', file: 'src/a.ts', line: 1, quote: ROWS[0]!, status: 'verified', note: 'Место 1' } as const;
    expect(go([own, quote], 'yes')).toMatchObject({ verdict: 'yes', evidence: [quote], probe: { outcome: 'clean', flaws: [], minor: [{ line: 1 }] } });
    expect(go([own], 'yes')).toMatchObject({ verdict: 'unknown' });
    expect(go([own, quote], 'almost').verdict).not.toBe('yes');
  });
});
