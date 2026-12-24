import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, HeroView } from '../src/contract/state.ts';
import { isSpot, judged, placeNow, type Accepted } from '../src/core/accepted.ts';
import { kitOf } from '../src/core/checks.ts';
import { readProbes } from '../src/core/form.ts';
import { lessons } from '../src/core/mentor.ts';
import { FLAWS, nearOf, PARTIAL, weigh, type RawProbe } from '../src/core/refute.ts';
import type { Answer, Check, Flaw, Probe } from '../src/core/types.ts';
import { hideSecrets } from '../src/facts/secrets.ts';
import { BY, clean, closeAll, engine, fake, no, none, yes, type Say } from './appWorld.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

const KIT = kitOf('app');
/** Проверка без ранения: неопасная находка оставляет её на «почти». */
const ID = 'Н7';
const CHECK = KIT.get(ID)!;
const AT = '2026-12-20T10:00:00.000Z';
const WHY = 'Удаляем временную заметку, терять в ней нечего';
afterEach(closeAll);

const NOTE = 'removeNote(id);';
const TRASH = 'clearTrash();';
const FILE = `// заметки\n${NOTE}\n// корзина\n${TRASH}\n`;
const files = { 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': FILE };
const place = (what: string, quote: string, line = 2, file = 'src/a.ts'): Flaw => ({ what, harm: false, file, line, quote });
const PLACES = [place('Удаление заметки', NOTE), place('Очистка корзины', TRASH, 4)];
const said = (...list: Flaw[]): Record<string, unknown> => ({ outcome: list.length ? 'нашёл' : 'не нашёл', flaws: list.map((f) => ({ ...f, harm: f.harm ? 'опасно' : 'неопасно' })), fixed: [] });

/** Герой после настоящей оценки: ответ и соседей мест записала сама программа. */
async function world(hunt: Say, o: { files?: Record<string, string>; first?: Say; before?: (d: string) => void; wait?: () => Promise<void> } = {}) {
  const [dir, d] = [tmp(), repo(o.files ?? files)];
  o.before?.(d);
  const h: Partial<Hero> = { version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }], createdAt: AT, answers: {}, readers: ['claude'] };
  put(dir, { 'heroes/hero-one.json': JSON.stringify(h) });
  const f = fake(o.first ?? yes, { hunt: (id, n) => (id === ID ? hunt(id, n) : {}), ...(o.wait ? { wait: o.wait } : {}) });
  const e = await engine(f, dir);
  const view = async (): Promise<HeroView> => (await e.api.state()).heroes[0]!;
  const answer = async (): Promise<Answer> => (await view()).answers[ID]!;
  return {
    d, dir, f, e, view, answer, disk: () => readFileSync(join(dir, 'heroes/hero-one.json'), 'utf8'),
    async study() { await e.api.assess('hero-one', ['arm'], BY, true); await e.idle(); return answer(); },
    async take(what: string, why = WHY) { const a = await answer(); await e.api.acceptFlaw('hero-one', ID, (a.before ?? a).probe!.flaws.find((x) => x.what === what)!, 'meant', why); return answer(); },
    async back(what: string) { await e.api.returnFlaw('hero-one', ID, (await view()).accepted!.find((x) => x.flaw.what === what)!.at); return answer(); },
  };
}

describe('принятая находка', () => {
  it('одну из двух — ответ по оставшейся, обе — ответ до поиска с его доказательствами, вернули — прежний слово в слово', async () => {
    const w = await world(() => said(...PLACES));
    const was = await w.study();
    expect(was).toMatchObject({ verdict: 'almost', why: 'Нашлись исключения: Удаление заметки; Очистка корзины.' });
    expect(await w.take('Удаление заметки')).toMatchObject({ verdict: 'almost', why: 'Нашлось исключение: Очистка корзины.', probe: { outcome: 'found', flaws: [{ what: 'Очистка корзины' }], taken: [{ at: 0 }] } });
    const all = await w.take('Очистка корзины');
    expect(all).toMatchObject({ verdict: 'yes', why: `Есть ${ID}`, judge: { by: 'model' }, evidence: [{ quote: 'export const sum' }], probe: { outcome: 'clean', flaws: [] } });
    expect((await w.view()).changes.at(-1)).toMatchObject({ note: 'Ваш ответ' });
    await w.back('Удаление заметки');
    expect(await w.back('Очистка корзины')).toEqual(was);
    expect(await w.view()).not.toHaveProperty('accepted');
  });
  it('новая оценка: модель о принятом промолчала или назвала только его — «да» без повтора, а вернули — ответ снова ниже', async () => {
    let now: Flaw[] = PLACES.slice(0, 1);
    const w = await world(() => said(...now));
    await w.study();
    await w.take('Удаление заметки');
    for (const list of [[place('Стирает заметку без вопроса', `// заметки\n${NOTE}`, 1)], []]) {
      now = list;
      const n = w.f.hunts.length;
      if (list.length === 0) commit(w.d, { 'src/a.ts': `// новое начало\n\n${FILE}` });
      expect((await w.study()).verdict).toBe('yes');
      expect(w.f.hunts.length - n).toBe(1);
    }
    expect(await w.back('Удаление заметки')).toMatchObject({ verdict: 'almost', why: 'Нашлось исключение: Удаление заметки.' });
  });
  it('изменённая строка и новая находка той же проверки — в силе', async () => {
    let now = PLACES.slice(0, 1);
    const w = await world(() => said(...now));
    await w.study();
    await w.take('Удаление заметки');
    now = PLACES;
    expect(await w.study()).toMatchObject({ verdict: 'almost', probe: { flaws: [{ what: 'Очистка корзины' }], taken: [{ flaw: { what: 'Удаление заметки' } }] } });
    now = [place('Удаляет всё', `${NOTE} removeAll();`)];
    commit(w.d, { 'src/a.ts': FILE.replace(NOTE, `${NOTE} removeAll();`) });
    expect(await w.study()).toMatchObject({ verdict: 'almost', probe: { flaws: [{ what: 'Удаляет всё' }, { what: 'Очистка корзины' }] } });
  });
  it('судье называем место, но не причину; второе мнение из-за принятого не зовём', async () => {
    const w = await world(() => said(...PLACES.slice(0, 1)));
    await w.study();
    await w.take('Удаление заметки');
    const n = w.f.asks.length;
    await w.study();
    const asks = w.f.asks.slice(n).filter((x) => x.ids.includes(ID));
    expect(asks).toHaveLength(1);
    for (const { a } of [...asks, w.f.hunts.at(-1)!]) {
      expect(a.prompt).toContain(`Владелец принял эти места, по ним не суди и нарушением их не называй:\n> src/a.ts:2\n> ${NOTE}`);
      expect(a.prompt).not.toContain(WHY);
      expect(a.prompt).not.toContain('Удаление заметки');
    }
  });
  it('решили посреди оценки — не потерялось', async () => {
    let gate: Promise<void> | null = null;
    const w = await world(() => said(...PLACES.slice(0, 1)), { wait: async () => { await gate; } });
    await w.study();
    let go = (): void => undefined;
    gate = new Promise((r) => { go = r; });
    await w.e.api.assess('hero-one', ['arm'], BY, false);
    await w.take('Удаление заметки');
    go();
    await w.e.idle();
    expect((await w.answer()).verdict).toBe('yes');
  });
  it('под «Не согласен» слово человека цело, а внутри всё пересчитано', async () => {
    const w = await world(() => said(...PLACES.slice(0, 1)));
    await w.study();
    await w.e.api.dispute('hero-one', ID, 'no', 'Моё слово');
    expect(await w.take('Удаление заметки')).toMatchObject({ verdict: 'no', why: 'Моё слово', before: { verdict: 'yes' } });
    await w.e.api.undispute('hero-one', ID);
    expect((await w.answer()).verdict).toBe('yes');
  });
  it('добавили источник — место узнаём по новому пути', async () => {
    let at = '';
    const w = await world(() => said({ ...PLACES[0]!, file: `${at}src/a.ts` }), { first: (id) => ({ ...yes(id), evidence: [{ ...none, kind: 'quote', file: `${at}src/sum.ts`, line: 1, quote: 'export const sum' }] }) });
    await w.study();
    await w.take('Удаление заметки');
    at = `${basename(w.d)}/`;
    await w.e.api.addSource('hero-one', { id: 'src-two', kind: 'folder', path: repo({ 'b.ts': 'export const b = 1;\n' }), remote: null });
    const first = w.f.asks.length;
    await w.study();
    const { flaw } = (await w.view()).accepted![0]!;
    expect(flaw.file).toMatch(/.+\/src\/a\.ts$/);
    expect(w.f.asks[first]!.a.prompt).toContain(`> ${flaw.file}:2`);
    expect((await w.answer()).probe!.taken).toHaveLength(1);
  });
  it('находку из незакоммиченной работы принять можно', async () => {
    let now = PLACES.slice(0, 1);
    let fixed: unknown[] = [];
    const w = await world(() => ({ ...said(...now), fixed }));
    await w.study();
    const q = await w.e.api.showQuest('hero-one', ID);
    await w.e.api.copyQuest('hero-one', q);
    now = [place('Новое место', 'wipeAll();', 1, 'src/new.ts')];
    fixed = [{ n: 1, file: 'src/a.ts', line: null, quote: 'if (await sure()) dropNote(id);' }];
    put(w.d, { 'src/a.ts': '// заметки\nif (await sure()) dropNote(id);\n', 'src/new.ts': 'wipeAll();\n' });
    await w.e.api.refreshHeroes();
    await w.e.api.checkQuest('hero-one', q, (await w.view()).tasks[0]!.works[0]!.path, BY, false);
    await w.e.idle();
    expect(await w.answer()).toMatchObject({ uncommitted: true, verdict: 'almost' });
    expect(await w.take('Новое место')).toMatchObject({ uncommitted: true, verdict: 'yes' });
  });
  it('секрет в причине, рядом с местом и в ответе до поиска на диск не попал; место с секретом не принять', async () => {
    const key = `sk-ant-api03-${'a1B2'.repeat(20)}`; // leak-ok: выдумано
    const w = await world(() => said(PLACES[0]!, place('Ключ в коде', `const key = '${key}';`, 3)), {
      files: { 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': `// заметки\n${NOTE}\nconst key = '${key}';\n` },
      first: (id) => ({ ...yes(id), why: `Есть ${id}, ключ ${key}` }),
    });
    await w.study();
    await w.take('Удаление заметки', `Ключ ${key} тут ни при чём`);
    const at = (await w.answer()).probe!.flaws[0]!;
    await expect(w.e.api.acceptFlaw('hero-one', ID, at, 'meant', WHY)).rejects.toThrow('секрет');
    await w.e.idle();
    expect(w.disk()).not.toContain(key.slice(0, 24));
    expect(w.disk()).toContain('"near"');
  });
  it('чужую находку, пустую причину и неизвестный вид не принимаем', async () => {
    const w = await world(() => said(...PLACES.slice(0, 1)));
    await w.study();
    const f = (await w.answer()).probe!.flaws[0]!;
    await expect(w.e.api.acceptFlaw('hero-one', ID, { ...f, file: 'src/b.ts' }, 'meant', WHY)).rejects.toThrow('уже нет');
    await expect(w.e.api.acceptFlaw('hero-one', ID, f, 'meant', '  ')).rejects.toThrow('почему');
    await expect(w.e.api.acceptFlaw('hero-one', ID, f, 'x' as 'meant', WHY)).rejects.toThrow('почему');
    expect(await w.view()).not.toHaveProperty('accepted');
  });
  it('задание закрывается и из взятого, и из незасчитанного, а вернули находку — оно прежнее', async () => {
    for (const failed of [false, true]) {
      const w = await world(() => said(...PLACES.slice(0, 1)));
      await w.study();
      const q = await w.e.api.showQuest('hero-one', ID);
      await w.e.api.copyQuest('hero-one', q);
      const task = async () => (await w.view()).tasks.find((x) => x.id === q)!;
      if (failed) { commit(w.d, { 'src/c.ts': 'export const c = 1;\n' }); await w.e.api.checkQuest('hero-one', q, null, BY, false); await w.e.idle(); }
      const was = await task();
      expect(was.state).toBe(failed ? 'failed' : 'sent');
      await w.take('Удаление заметки');
      expect(await task()).toMatchObject({ state: 'done', byUser: true });
      await w.back('Удаление заметки');
      expect(await task()).toEqual(was);
      await closeAll();
    }
  });
  it('все места задания приняли, а сделать осталось другое — перепроверка о принятом не спрашивает', async () => {
    const w = await world(() => said(...PLACES));
    await w.study();
    const q = await w.e.api.showQuest('hero-one', ID);
    await w.e.api.copyQuest('hero-one', q);
    await w.take('Удаление заметки');
    commit(w.d, { 'src/a.ts': `// заметки\n${NOTE}\n// корзина\nif (await sure()) emptyTrash();\n` });
    const f = w.f.hunts.length;
    await w.e.api.checkQuest('hero-one', q, null, BY, false);
    await w.e.idle();
    expect(w.f.hunts[f]!.a.prompt).toContain('Работу сдали ради мест №1 из списка ниже');
    expect(w.f.hunts[f]!.a.prompt).not.toContain('Удаление заметки');
  });
});

describe('данных не хватает', () => {
  const near = (f: Flaw): Flaw => ({ ...f, near: nearOf(FILE.split('\n'), f, (s) => s) });
  const base: Answer = { id: ID, verdict: 'almost', why: 'Нашлось исключение: Удаление заметки.', evidence: [{ kind: 'quote', file: 'src/a.ts', line: 2, quote: NOTE, status: 'verified', note: 'Удаление заметки' }], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: CHECK.version };
  const probe = (more: Partial<Probe> = {}): Probe => ({ outcome: 'found', was: 'yes', places: [], flaws: [near(PLACES[0]!)], ...more });
  const taken = (f: Flaw, more: Partial<Accepted> = {}): Accepted => ({ check: ID, version: CHECK.version, flaw: f, kind: 'meant', why: WHY, at: AT, ...more });
  const all = [taken(near(PLACES[0]!))];

  it('старый ответ без прежних доказательств — «неизвестно», а вернули — прежний', () => {
    const a = { ...base, probe: probe() };
    const now = judged(a, all, CHECK);
    expect(now).toMatchObject({ verdict: 'unknown', why: PARTIAL });
    expect(judged(now, [], CHECK)).toEqual(a);
  });
  it('первый ответ был «почти» — остаётся «почти»; список обрезан — «неизвестно»; был «нет» — «нет»', () => {
    const first = { why: 'Почти везде', evidence: [], named: 1 };
    const say = (more: Partial<Probe>, a: Partial<Answer> = {}): string => judged({ ...base, ...a, probe: probe(more) }, all, CHECK).verdict;
    expect(say({ was: 'almost', first })).toBe('almost');
    expect(say({ was: 'almost' })).toBe('unknown');
    expect(say({ was: 'almost' }, { why: 'Почти везде есть отмена' })).toBe('almost');
    expect(say({ first: { ...first, named: 0 }, cut: 1 })).toBe('unknown');
    expect(say({ was: 'no', first }, { verdict: 'no' })).toBe('no');
    expect(say({ first: { ...first, named: 0 } })).toBe('yes');
  });
  it('условия проверки сменились — принятое не действует', () => {
    const a = { ...base, probe: probe() };
    expect(judged(a, [taken(near(PLACES[0]!), { version: CHECK.version - 1 })], CHECK)).toBe(a);
  });
  it('модель назвала больше, чем помещается: приняли все видимые — всё равно не «да»', async () => {
    const lines = Array.from({ length: FLAWS + 1 }, (_, i) => `remove${i}(id);`);
    const json = { run: 'r', checks: [{ id: ID, ...said(...lines.map((q, i) => place(`Место ${i}`, q, i + 1))), places: [], why: '' }] };
    const raw = readProbes(json, 'r', [ID])[0]!;
    const reader = { lines: async () => lines, commitDate: async () => null, urlAnswers: async () => false } as unknown as Parameters<typeof weigh>[5];
    const { answer } = await weigh({ ...base, verdict: 'yes', why: 'Есть', evidence: [] }, 0, [], raw as RawProbe, CHECK as Check, reader);
    expect(answer.probe).toMatchObject({ cut: 1 });
    expect(judged(answer, answer.probe!.flaws.map((f) => taken(f)), CHECK)).toMatchObject({ verdict: 'unknown', why: PARTIAL });
  });
  it('место узнаём по строке и соседям: такая же строка рядом его не подменит', () => {
    const at = (text: string, line: number, quote = NOTE): Flaw => { const f = place('x', quote, line); return { ...f, near: nearOf(text.split('\n'), f, hideSecrets) }; };
    const two = `function a() {\n  ${NOTE}\n}\nfunction b() {\n  ${NOTE}\n}\n`;
    const a = at(two, 2);
    expect(a.near).toMatchObject({ up: 'function a() {', down: 'function b() {', twin: true });
    expect(isSpot(a, at(two, 5))).toBe(false);
    // Принятое удалили, двойник остался: сосед у него похож только с одной стороны.
    expect(placeNow(`function b() {\n  ${NOTE}\n}\n`.split('\n'), a, hideSecrets)).toBeNull();
    expect(placeNow(`// новое\n\n${two}`.split('\n'), a, hideSecrets)).toMatchObject({ line: 4 });
    expect(isSpot(at(FILE, 2), at(FILE, 1, `// заметки\n${NOTE}`))).toBe(true);
    expect(isSpot(at(FILE, 2), at(FILE.replace(NOTE, `${NOTE} removeAll();`), 2))).toBe(false);
    const key = `const k = 'sk-ant-api03-${'a1B2'.repeat(20)}';`; // leak-ok: выдумано
    const sealed = { ...at(key, 1, key), quote: hideSecrets(key) };
    expect(isSpot(sealed, sealed)).toBe(false);
  });
  it('«да» с ваших слов не учит других героев', () => {
    const teacher = (a: Answer) => [{ id: 't', type: 'app' as const, mayTeach: true, answers: { И8: a } }];
    const pupil = { id: 'p', type: 'app' as const, stage: 'all' as const, answers: { И8: { ...base, id: 'И8', verdict: 'no' as const } } };
    const good: Answer = { ...base, id: 'И8', verdict: 'yes', evidence: [{ kind: 'quote', file: 'a.ts', quote: 'x', status: 'verified' }] };
    expect(lessons(pupil, teacher(good))).toHaveLength(1);
    expect(lessons(pupil, teacher({ ...good, probe: probe({ outcome: 'clean', flaws: [], taken: [{ at: 0, flaw: PLACES[0]! }] }) }))).toHaveLength(0);
  });
  it('испорченная запись выпадает одна, остальное и сам герой на месте', async () => {
    const [dir, d] = [tmp(), repo(files)];
    const h = { version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: 's', kind: 'folder', path: d, remote: null }], createdAt: AT, answers: { [ID]: { ...base, probe: probe() } }, accepted: [{ check: ID }, null, ...all, { ...all[0], kind: 'odd' }], objections: 'x' };
    put(dir, { 'heroes/hero-one.json': JSON.stringify(h) });
    const v = (await (await engine(fake(no, { hunt: clean }), dir)).api.state()).heroes[0]!;
    expect(v.accepted).toEqual(all);
    expect(v).not.toHaveProperty('objections');
    expect(g(d, 'status', '--porcelain')).toBe('');
  });
});
