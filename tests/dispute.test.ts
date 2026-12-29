import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { socketPath } from '../src/app/agents.ts';
import type { Hero, HeroView } from '../src/contract/state.ts';
import { WAITING, type Objection } from '../src/core/accepted.ts';
import { kitOf } from '../src/core/checks.ts';
import { nearOf } from '../src/core/refute.ts';
import type { Answer, Flaw } from '../src/core/types.ts';
import { BY, closeAll, engine, fake, yes, type Say } from './appWorld.ts';
import { commit, put, repo, tmp } from './helpers.ts';
import { dropUsers, socketUser } from './socketUser.ts';

const KIT = kitOf('app');
const ID = 'И12';
const AT = '2026-12-20T10:00:00.000Z';
const WHY = 'Временная заметка: терять в ней нечего';
const NOTE = 'removeNote(id);';
const TRASH = 'clearTrash();';
const FILE = `// заметки\n${NOTE}\n// корзина\n${TRASH}\n`;
const files = { 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': FILE };
const place = (what: string, quote: string, line: number, harm = false): Flaw => { const f = { what, harm, file: 'src/a.ts', line, quote }; return { ...f, near: nearOf(FILE.split('\n'), f, (s) => s) }; };
const PLACES = [place('Удаление заметки', NOTE, 2), place('Очистка корзины', TRASH, 4)];
afterEach(async () => { dropUsers(); await closeAll(); });

const judge: Answer['judge'] = { by: 'model', runner: 'claude', model: 'opus', effort: 'high' };
const answer = (id: string, more: Partial<Answer> = {}): Answer => ({ id, verdict: 'no', why: `Нет ${id}`, evidence: [], judge, at: AT, checkVersion: KIT.get(id)!.version, ...more });
const found = (flaws: Flaw[]): Partial<Answer> => ({
  verdict: 'almost', why: `Нашлись исключения: ${flaws.map((f) => f.what).join('; ')}.`, evidence: flaws.map((f) => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what })),
  probe: { outcome: 'found', was: 'yes', places: [], flaws, first: { why: 'Есть', evidence: [{ kind: 'quote', file: 'src/sum.ts', quote: 'export const sum', status: 'verified' }], named: 0 } },
});
/** Герой с двумя находками у И12 и агент в его папке. */
async function world(o: { answers?: Answer[]; hero?: Partial<Hero>; hunt?: Say; settings?: object; first?: Say } = {}) {
  const [dir, d] = [tmp(), repo(files)];
  const h: Partial<Hero> = {
    version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }], createdAt: AT, assessedAt: AT, readers: ['claude'], runs: [{ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['ui'], input: 0, output: 0, usd: null }],
    answers: Object.fromEntries((o.answers ?? [answer(ID, found(PLACES))]).map((a) => [a.id, a])), ...o.hero,
  };
  put(dir, { 'heroes/hero-one.json': JSON.stringify(h), 'settings.json': JSON.stringify({ version: 1, welcomed: true, agents: true, agentsSubmit: true, ...o.settings }) });
  const f = fake(o.first ?? yes, { hunt: o.hunt ?? (() => ({ fixed: [] })) });
  const e = await engine(f, dir);
  const u = await socketUser(socketPath(dir), d);
  const view = async (): Promise<HeroView> => (await e.api.state()).heroes[0]!;
  const keys = async (task = ID): Promise<string[]> => [...(await u.tool('get_task', { task })).text.matchAll(/^- (\S+-[0-9a-f]{8}): /gm)].map((m) => m[1]!);
  const say = (finding: string, why = WHY, kind = 'так задумано') => u.tool('dispute_finding', { finding, kind, why });
  return {
    d, dir, e, f, u, view, keys, say, disk: () => readFileSync(join(dir, 'heroes/hero-one.json'), 'utf8'),
    async refused(finding: string, why?: string, kind?: string) { const r = await say(finding, why, kind); expect(r.bad, r.text).toBe(true); return r.text; },
    async decide(agree: boolean) { const x = (await view()).objections!.find((y) => !y.decided)!; await e.api.decideObjection('hero-one', x.check, x.at, agree); },
  };
}

describe('агент возражает на находку', () => {
  it('до ответа человека всё прежнее и сдать нельзя; согласился — находка принята, ответ и уровень новые, агент видит решение', async () => {
    const w = await world();
    const was = await w.view();
    const [first] = await w.keys();
    expect(first).toMatch(/^И12-[0-9a-f]{8}$/);
    const r = await w.say(first!);
    expect(r).toMatchObject({ bad: false, text: expect.stringContaining('увидит человек') as string });
    const now = await w.view();
    expect(now).toMatchObject({ answers: was.answers, level: was.level, objections: [{ check: ID, kind: 'meant', why: WHY, flaw: { what: 'Удаление заметки' } }] });
    expect((await w.e.api.state()).agents.last).toMatchObject({ did: { what: 'object', hero: 'one' } });
    const id = /Номер задания: (q-[\w-]+)/.exec((await w.u.tool('take_task', { task: ID })).text)![1]!;
    commit(w.d, { 'src/b.ts': 'export const b = 1;\n' });
    expect(await w.u.tool('submit_task', { task: id })).toMatchObject({ bad: true, text: expect.stringContaining('Сначала человек ответит на возражение') as string });
    expect((await w.u.tool('get_task', { task: id })).text).toMatch(/человек ещё не ответил/);
    await w.decide(true);
    expect(await w.view()).toMatchObject({ answers: { [ID]: { verdict: 'almost', why: 'Нашлось исключение: Очистка корзины.' } }, accepted: [{ kind: 'meant', why: WHY, agent: expect.any(String) as string }] });
    const text = (await w.u.tool('get_task', { task: id })).text;
    expect(text).toContain(`- ${ID}: 1 из прежних находок человек принял`);
    expect(await w.keys(id)).toHaveLength(1);
    expect(w.f.asks).toHaveLength(0);
  });
  it('отказ окончательный: ни тот же ключ, ни цитата другой длины его не обойдут; сам человек передумать может', async () => {
    let now = PLACES.slice(0, 1).map(({ near: _, ...f }) => f as Flaw);
    const w = await world({ hunt: (id) => (id === ID ? { outcome: 'нашёл', flaws: now.map((f) => ({ ...f, harm: 'неопасно' })) } : {}) });
    const [first] = await w.keys();
    await w.say(first!);
    expect(await w.refused(first!)).toContain('уже возразили');
    await w.decide(false);
    expect(await w.refused(first!)).toContain('Человек решил: исправить');
    expect((await w.u.tool('get_task', { task: ID })).text).toMatch(new RegExp(`${first}: .+Человек решил: исправить`));
    now = [{ ...now[0]!, quote: `// заметки\n${NOTE}`, line: 1 }];
    // Другой ответ с той же находкой: прежнее место узнаётся по строке, а не по ключу.
    commit(w.d, { 'src/a.ts': `// начало\n${FILE}` });
    await w.e.api.assess('hero-one', ['ui'], BY, true);
    await w.e.idle();
    const flaws = (await w.view()).answers[ID]!.probe!.flaws;
    const at = flaws.findIndex((f) => f.quote.includes(NOTE));
    const key = (await w.keys())[at]!;
    expect(key).not.toBe(first);
    expect(await w.refused(key)).toContain('Человек решил: исправить');
    await w.e.api.acceptFlaw('hero-one', ID, flaws[at]!, 'meant', 'Передумал');
    expect((await w.view()).accepted).toHaveLength(1);
  });
  it('принятая находка с домашней папкой в строке из текста задания уходит', async () => {
    const lines = [`wipe('${homedir()}/data');`, TRASH];
    const src = `// заметки\n${lines[0]!}\n// корзина\n${lines[1]!}\n`;
    const at = (what: string, quote: string, line: number): Flaw => { const f = { what, harm: false, file: 'src/a.ts', line, quote }; return { ...f, near: nearOf(src.split('\n'), f, (s) => s) }; };
    const list = [at('Стирание папки', lines[0]!, 2), at('Очистка корзины', TRASH, 4)];
    const w = await world({ answers: [answer(ID, found(list))] });
    commit(w.d, { 'src/a.ts': src });
    const id = /Номер задания: (q-[\w-]+)/.exec((await w.u.tool('take_task', { task: ID })).text)![1]!;
    expect((await w.u.tool('get_task', { task: id })).text).toContain('src/a.ts:2');
    await w.e.api.acceptFlaw('hero-one', ID, list[0]!, 'meant', 'так надо');
    const text = (await w.u.tool('get_task', { task: id })).text;
    expect(text).not.toContain('src/a.ts:2');
    expect(text).toContain('src/a.ts:4');
  });
  it('находка с домашней папкой ждёт человека — в список свободных она не возвращается', async () => {
    const src = `// заметки\nwipe('${homedir()}/data');\n`;
    const f = { what: 'Стирание папки', harm: false, file: 'src/a.ts', line: 2, quote: `wipe('${homedir()}/data');` };
    const w = await world({ answers: [answer(ID, found([{ ...f, near: nearOf(src.split('\n'), f, (s) => s) }]))] });
    commit(w.d, { 'src/a.ts': src });
    expect((await w.u.tool('list_tasks', {})).text).toContain(`Ключ: ${ID}`);
    expect((await w.say((await w.keys())[0]!, WHY, 'закроет только человек')).bad).toBe(false);
    expect((await w.u.tool('list_tasks', {})).text).not.toContain(`Ключ: ${ID}`);
  });
  it('неизвестный и устаревший ключ, чужой герой, выключенный переключатель, пустая причина', async () => {
    const w = await world();
    const [first] = await w.keys();
    for (const k of ['И12-00000000', 'Я9-3fa2c19b', 'Ц4', 'И8']) expect(await w.refused(k)).toContain('Такой находки уже нет');
    expect(await w.refused(ID)).toContain('Возражайте на отдельные находки');
    expect(await w.refused(first!, ' \u202E\u200B ')).toContain('почему');
    expect(await w.refused(first!, 'x'.repeat(401))).toContain('не длиннее 400');
    expect((await w.u.tool('dispute_finding', { hero: 'two', finding: first!, kind: 'так задумано', why: WHY })).bad).toBe(true);
    await w.e.api.saveSettings({ agentsSubmit: false });
    expect(await w.refused(first!)).toContain('не разрешил');
    expect((await w.u.tool('get_task', { task: ID })).text).not.toContain('dispute_finding');
    expect(await w.view()).not.toHaveProperty('objections');
  });
  it('на слова человека, формы, испытания и программы возразить нельзя', async () => {
    const by = (id: string, j: Answer['judge']): Answer => answer(id, { judge: j });
    const w = await world({ answers: [by('И8', { by: 'program' }), by('И2', { by: 'trial' } as Answer['judge']), answer('И3', { judge: { by: 'user' }, before: answer('И3') }), answer('И4', { verdict: 'yes' })] });
    expect(await w.refused('И8')).toContain('посчитала сама');
    expect(await w.refused('И2')).toContain('посчитала сама');
    expect(await w.refused('И3')).toContain('человек ответил сам');
    expect(await w.refused('И4')).toContain('уже нет');
  });
  it('двадцать первое не берём, а секрет и невидимые символы в причине до диска не доходят', async () => {
    const flaw = PLACES[0]!;
    const old = Array.from({ length: WAITING - 1 }, (_, i): Objection => ({ check: 'И8', version: KIT.get('И8')!.version, flaw: { ...flaw, quote: `f${i}();`, near: { rows: [`f${i}();`], up: 'a', down: 'b' } }, kind: 'wrong', why: 'x', at: new Date(Date.parse(AT) + i).toISOString(), agent: 'Claude Code' }));
    const w = await world({ answers: [answer(ID, found(PLACES)), answer('И8', found(old.map((o) => o.flaw!)))], hero: { objections: old } });
    const [first, second] = await w.keys();
    const key = `sk-ant-api03-${'a1B2'.repeat(20)}`; // leak-ok: выдумано
    await w.say(first!, `Ключ ${key}\u202E наоборот\n<b>жирно</b>`);
    const why = (await w.view()).objections!.at(-1)!.why;
    expect(why).not.toMatch(/[\u202E\n]|a1B2a1B2/);
    expect(why).toContain('<b>жирно</b>');
    expect(w.disk()).not.toContain(key.slice(0, 24));
    expect(await w.refused(second!)).toContain(`Без ответа человека уже ${WAITING}`);
  });
  it('причины нет ни в одном ответе агенту', async () => {
    const w = await world();
    const [first] = await w.keys();
    await w.say(first!, WHY, 'закроет только человек');
    for (const step of [() => undefined, () => w.decide(true)]) {
      await step();
      for (const [t, a] of [['get_hero', {}], ['get_hero', { stat: 'Надёжность' }], ['list_tasks', { full: true }], ['get_task', { task: ID }]] as const) expect((await w.u.tool(t, a)).text, t).not.toContain(WHY.slice(0, 20));
    }
  });
  it('«закроет только человек» обо всём, что осталось, — задания нет, проверка ждёт человека; «нет, исправить» возвращает его', async () => {
    const w = await world();
    const [first, second] = await w.keys();
    await w.say(first!, WHY, 'закроет только человек');
    expect((await w.view()).quests.map((q) => q.key)).toContain(ID);
    await w.say(second!, WHY, 'закроет только человек');
    expect((await w.view()).quests.map((q) => q.key)).not.toContain(ID);
    expect((await w.view()).owner).toContain(ID);
    expect((await w.u.tool('list_tasks')).text).toContain(`Ждут ответа человека на возражение: ${ID}`);
    expect(await w.u.tool('get_task', { task: ID })).toMatchObject({ bad: true, text: expect.stringContaining('Сначала человек ответит') as string });
    await w.decide(false);
    expect((await w.view()).quests.map((q) => q.key)).toContain(ID);
  });
  it('на весь ответ: согласие одной кнопкой невозможно, свой ответ человека убирает возражение', async () => {
    const w = await world({ answers: [answer('И8')] });
    expect((await w.u.tool('get_task', { task: 'И8' })).text).toContain('- И8: весь ответ');
    await w.say('И8', WHY, 'находка неверна');
    await expect(w.decide(true)).rejects.toThrow('Не согласен');
    expect((await w.view()).answers['И8']!.verdict).toBe('no');
    await w.e.api.dispute('hero-one', 'И8', 'yes', 'Отмена есть');
    expect(await w.view()).not.toHaveProperty('objections');
  });
  it('находка исчезла после новой оценки — возражения нет', async () => {
    const w = await world({ hunt: (id) => (id === ID ? { fixed: [1, 2].map((n) => ({ n, file: 'src/a.ts', line: null, quote: 'if (await sure()) drop(id);' })) } : {}) });
    const [first] = await w.keys();
    await w.say(first!);
    commit(w.d, { 'src/a.ts': '// заметки\nif (await sure()) drop(id);\n' });
    await w.e.api.assess('hero-one', ['ui'], BY, true);
    await w.e.idle();
    expect((await w.view()).answers[ID]!.verdict).toBe('yes');
    expect(await w.view()).not.toHaveProperty('objections');
  });
  it('человек решил после последней проверки — тот же код сдать можно', async () => {
    const w = await world({ hunt: () => ({ outcome: 'нашёл', flaws: PLACES.map((f) => ({ ...f, harm: 'неопасно' })) }) });
    const id = /Номер задания: (q-[\w-]+)/.exec((await w.u.tool('take_task', { task: ID })).text)![1]!;
    commit(w.d, { 'src/b.ts': 'export const b = 1;\n' });
    expect(await w.u.tool('submit_task', { task: id })).toMatchObject({ bad: false });
    await w.e.idle();
    expect(await w.u.tool('submit_task', { task: id })).toMatchObject({ bad: true, text: expect.stringContaining('ничего не изменилось') as string });
    await w.e.api.acceptFlaw('hero-one', ID, (await w.view()).answers[ID]!.probe!.flaws[0]!, 'meant', WHY);
    expect(await w.u.tool('submit_task', { task: id })).toMatchObject({ bad: false });
  });
});
