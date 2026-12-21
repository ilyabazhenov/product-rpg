import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkById, checksFor, checksOf } from '../src/core/checks.ts';
import { accept, isStale, needsSecondOpinion, settle } from '../src/core/change.ts';
import { findQuote, judge, type EvidenceReader } from '../src/core/evidence.ts';
import { ANSWER_SCHEMA, readAnswers, readAttacks } from '../src/core/form.ts';
import { heroLevel, statLevel } from '../src/core/levels.ts';
import { lessons } from '../src/core/mentor.ts';
import { QUEST_MARK, quests, questText } from '../src/core/quest.ts';
import { STATS, type Answer, type Answers, type Stat, type Verdict } from '../src/core/types.ts';

const read = (n: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'));
const RU: Record<string, Verdict> = { да: 'yes', почти: 'almost', нет: 'no', неизвестно: 'unknown', 'не подходит': 'na' };
const raw = read('answers') as Record<string, Record<string, string>>;
const want = read('levels') as Record<string, Record<string, { lv: number; unk: number; wound: string[] }>>;
const NAMES: Partial<Record<Stat, string>> = { ui: 'Интерфейс', sp: 'Скорость', sec: 'Безопасность', arm: 'Надёжность', rel: 'Релиз', arc: 'Архитектура', stk: 'Стек', tst: 'Тесты' };

const answer = (id: string, verdict: Verdict, more: Partial<Answer> = {}): Answer => ({
  id, verdict, why: 'причина', evidence: [{ kind: 'quote', file: 'a.ts', line: 1, quote: 'x', status: 'verified' }],
  judge: { by: 'model', runner: 'claude', model: 'm', effort: 'medium' }, at: '2026-12-20T00:00:00Z', checkVersion: 1, ...more,
});
const product = (p: string): Answers => Object.fromEntries(Object.entries(raw[p]!).map(([id, v]) => [id, answer(id, RU[v]!)]));
/** Новая версия третьего продукта ещё не выходила. */
const opts = (p: string) => ({ unreleased: p === 'c' });

describe('проверки', () => {
  it('100 проверок, по десять на характеристику, номера не повторяются', () => {
    const all = checksFor('app');
    expect(all).toHaveLength(100);
    expect(new Set(all.map((c) => c.id)).size).toBe(100);
    for (const s of STATS) expect(checksOf(s)).toHaveLength(10);
  });
  it('у каждой назван источник ответа, а у ответов модели — вид доказательства', () => {
    for (const c of checksFor('app')) {
      expect(['program', 'model', 'trial']).toContain(c.by);
      if (c.by === 'model' || c.reads) expect(c.accepts?.length, c.id).toBeGreaterThan(0);
      expect(c.todo, c.id).toMatch(/^[А-Я]/);
    }
  });
  it('у остальных типов проверок пока нет', () => expect(checksFor('bot')).toEqual([]));
});

describe('уровни продуктов-образцов', () => {
  for (const p of Object.keys(raw)) for (const [stat, name] of Object.entries(NAMES)) {
    it(`${p}: ${name}`, () => {
      const got = statLevel(stat as Stat, product(p), opts(p));
      const w = want[p]![name]!;
      expect({ lv: got.level, unk: got.unknown, wound: got.wounds }).toEqual({ lv: w.lv, unk: w.unk, wound: w.wound });
    });
  }
  it('средний уровень считается по оценённым характеристикам', () => {
    expect(heroLevel(product('c'), opts('c')).average).toBe(3.4);
    expect(heroLevel({}).level).toBeNull();
  });
  it('«Агенты»: придуманный пример с «почти», «не подходит» и ранением', () => {
    const v: Verdict[] = ['yes', 'almost', 'yes', 'yes', 'unknown', 'na', 'no', 'yes', 'no', 'na'];
    const a = Object.fromEntries(v.map((x, i) => [`Г${i + 1}`, answer(`Г${i + 1}`, x)]));
    expect(statLevel('agt', a)).toEqual({ stat: 'agt', level: 5, unknown: 1, wounds: ['Г9'] });
  });
});

describe('задания', () => {
  const lo = product('a');
  const list = quests('app', lo);
  it('ранения идут первыми, связанные проверки чинятся одним заданием', () => {
    const firstCalm = list.findIndex((q) => !q.wound);
    expect(list.slice(firstCalm).some((q) => q.wound)).toBe(false);
    expect(list[0]!.checks).toEqual(['Б2', 'Т1']);
    expect(list[0]!.gains).toEqual([{ stat: 'sec', from: 2, to: 3 }, { stat: 'stk', from: 4, to: 5 }]);
  });
  it('«неизвестно» заданием не становится', () => {
    for (const q of list) for (const id of q.checks) expect(lo[id]!.verdict).not.toBe('unknown');
  });
  it('текст влезает в ссылку и помечен', () => {
    const big = { ...lo, Б2: answer('Б2', 'no', { why: 'я'.repeat(9000) }) };
    const t = questText('Демо', quests('app', big)[0]!, big);
    expect(t.length).toBeLessThanOrEqual(4600);
    expect(t.startsWith(QUEST_MARK)).toBe(true);
  });
});

describe('наставник', () => {
  const ids = Object.keys(raw);
  const teachers = ids.map((id) => ({ id, type: 'app' as const, answers: product(id), mayTeach: true }));
  const all = (t: typeof teachers) => ids.flatMap((id) => lessons({ id, type: 'app', answers: product(id), opts: opts(id) }, t));
  it('между четырьмя продуктами 27 уроков', () => expect(all(teachers)).toHaveLength(27));
  it('без разрешения никто не учит', () => {
    expect(all(teachers.map((t) => ({ ...t, mayTeach: false })))).toEqual([]);
    const only = all(teachers.map((t) => ({ ...t, mayTeach: t.id === 'd' })));
    expect(new Set(only.map((l) => l.teacher))).toEqual(new Set(['d']));
  });
  it('непроверенное доказательство учителя не годится', () => {
    const weak = teachers.map((t) => ({ ...t, answers: Object.fromEntries(Object.entries(t.answers).map(([k, a]) => [k, { ...a, evidence: a.evidence.map((e) => ({ ...e, status: 'claimed' as const })) }])) }));
    expect(all(weak)).toEqual([]);
  });
  it('слова пользователя — не доказательство учителя', () => {
    const said = teachers.map((t) => ({ ...t, answers: Object.fromEntries(Object.entries(t.answers).map(([k, a]) => [k, { ...a, judge: { by: 'user' as const } }])) }));
    expect(all(said)).toEqual([]);
  });
  it('сначала ранения', () => {
    const l = lessons({ id: 'a', type: 'app', answers: product('a') }, teachers);
    expect(l[0]!.wound).toBe(true);
  });
});

describe('доказательства', () => {
  const reader: EvidenceReader = {
    lines: async (f) => (f === 'src/a.ts' ? ['const a = 1;', '', '  function save() {', '    write(a);', '  }', 'const a = 1;'] : f.startsWith('productrpg-facts/chats/') ? ['Claude, 09:30:', 'прошёл сценарий', '', 'Пользователь, 10:05:', 'прошёл ещё раз'] : f === 'docs/runs.md' ? ['10.12.2026', 'прогон утром', 'прогон вечером'] : null),
    writtenAt: async (f, line) => (f === 'docs/runs.md' ? (line === 2 ? '2026-12-10T08:00:00Z' : '2026-12-10T12:00:00Z') : null),
    commitDate: async (h) => (h === 'abcdef1' ? '2026-12-01T00:00:00Z' : null),
    urlAnswers: async (u) => u === 'https://ok.example/',
  };
  const b4 = checkById('Б4')!;
  const ask = (verdict: Verdict, evidence: Answer['evidence'], check = b4, exceptions: string[] = []) =>
    judge({ id: check.id, verdict, why: 'потому', exceptions, evidence }, check, reader, { ui: '2026-12-10T10:00:00Z', code: '2026-12-10T10:00:00Z' });

  it('цитата ищется дословно, номер строки поправляется', () => {
    const l = ['a', 'const a = 1;', 'b', 'const a = 1;'];
    expect(findQuote(l, 'const a = 1;', 4)).toBe(4);
    expect(findQuote(l, 'const  a = 1;\nb', 9)).toBe(2);
    expect(findQuote(l, 'const a = 2;')).toBeNull();
    expect(findQuote(l, ' ')).toBeNull();
  });
  it('выдуманная цитата, файл и коммит не принимаются', async () => {
    for (const e of [{ kind: 'quote', file: 'src/a.ts', quote: 'нет такого' }, { kind: 'quote', file: '../x', quote: 'const a' }, { kind: 'commit', commit: '1234567' }, { kind: 'url', url: 'https://no/' }] as const) {
      const r = await ask('yes', [{ ...e, status: 'claimed' }]);
      expect(r.problem).toBeTruthy();
      expect(r.evidence[0]!.status).toBe('failed');
    }
  });
  it('настоящая цитата сверена, «да» принимается', async () => {
    const r = await ask('yes', [{ kind: 'quote', file: 'src/a.ts', line: 1, quote: 'function save() {\nwrite(a);', status: 'claimed' }]);
    expect(r).toMatchObject({ verdict: 'yes', evidence: [{ status: 'verified', line: 3 }] });
    expect(r.problem).toBeUndefined();
  });
  it('там, где нужен замер, цитата не годится', async () => {
    const r = await ask('yes', [{ kind: 'quote', file: 'src/a.ts', quote: 'const a = 1;', status: 'claimed' }], checkById('С1')!);
    expect(r.problem).toContain('другое доказательство');
  });
  it('запись старше последней правки экранов не годится, дату чата ставит программа', async () => {
    const e = (f: string, date?: string) => [{ kind: 'record' as const, file: f, quote: 'прошёл сценарий', status: 'claimed' as const, ...(date ? { date } : {}) }];
    expect((await ask('yes', e('productrpg-facts/chats/2026-12-09-a.md', '2026-12-20'), checkById('И1')!)).problem).toContain('старше');
    expect((await ask('yes', e('productrpg-facts/chats/2026-12-11-a.md'), checkById('И1')!)).problem).toBeUndefined();
  });
  it('в день правки запись из более раннего коммита устарела, а разговор до коммита принимается с пометкой', async () => {
    const e = (file: string, quote: string) => [{ kind: 'record' as const, file, quote, date: '2026-12-10', status: 'claimed' as const }];
    const chat = 'productrpg-facts/chats/2026-12-10-a.md';
    expect(await ask('yes', e(chat, 'прошёл сценарий'), checkById('И1')!)).toMatchObject({ verdict: 'yes', evidence: [{ status: 'claimed', note: expect.stringContaining('до коммита') as string }] });
    expect(await ask('yes', e(chat, 'прошёл ещё раз'), checkById('И1')!)).toMatchObject({ verdict: 'yes', evidence: [{ status: 'verified' }] });
    // Правка в час ночи по местному времени — это ещё вчера по UTC, как и в выписке.
    const night = { ui: '2026-12-11T01:00:00+04:00' };
    expect((await judge({ id: 'И1', verdict: 'yes', why: 'п', exceptions: [], evidence: e(chat, 'прошёл ещё раз') }, checkById('И1')!, reader, night)).problem).toBeUndefined();
    expect((await ask('yes', e('docs/runs.md', 'прогон утром'), checkById('Н3')!)).problem).toContain('старше');
    expect((await ask('yes', e('docs/runs.md', 'прогон вечером'), checkById('Н3')!)).verdict).toBe('yes');
  });
  it('не мерили — «неизвестно», плохой замер — «нет»', async () => {
    const none = [{ kind: 'searched' as const, where: ['docs'], status: 'claimed' as const }];
    const quote = { kind: 'quote' as const, file: 'src/a.ts', quote: 'const a = 1;', status: 'claimed' as const };
    const c6 = checkById('С6')!;
    expect(await ask('no', none, c6)).toMatchObject({ verdict: 'unknown', note: expect.stringContaining('Замера') as string });
    expect((await ask('no', [...none, quote], c6)).problem).toContain('неизвестно');
    expect(await ask('no', [{ kind: 'measure', command: 'ps', output: '900 МБ', status: 'claimed' }], c6)).toMatchObject({ verdict: 'no' });
    // Остальным проверкам «искал и не нашёл» хватает.
    expect((await ask('no', none)).verdict).toBe('no');
  });
  it('где хватает одного исключения, «почти» становится «нет»', async () => {
    const ev = [{ kind: 'quote' as const, file: 'src/a.ts', quote: 'const a = 1;', status: 'claimed' as const }];
    expect(await ask('almost', ev, checkById('А1')!, ['устарела одна фраза'])).toMatchObject({ verdict: 'no', note: expect.stringContaining('исключения') as string });
    expect((await ask('almost', [{ kind: 'searched', where: ['docs'], status: 'claimed' }], checkById('Б6')!, ['не описан телефон'])).verdict).toBe('no');
    expect((await ask('almost', ev, checkById('Н9')!, ['смена сети'])).verdict).toBe('almost');
  });
  it('«почти»: исключения названы, больше трёх — «нет»', async () => {
    const ev = [{ kind: 'quote' as const, file: 'src/a.ts', quote: 'const a = 1;', status: 'claimed' as const }];
    expect((await ask('almost', ev)).problem).toBeTruthy();
    expect((await ask('almost', ev, b4, ['а', 'б'])).verdict).toBe('almost');
    expect((await ask('almost', ev, b4, ['а', 'б', 'в', 'г'])).verdict).toBe('no');
  });
  it('«не подходит» только там, где это разрешено', async () => {
    expect((await ask('na', [])).problem).toBeTruthy();
    expect((await ask('na', [], checkById('Б3')!)).problem).toContain('условие');
    expect((await ask('na', [{ kind: 'searched', where: ['src'], status: 'claimed' }], checkById('Б3')!)).problem).toBeUndefined();
  });
  it('пустая цитата ничего не доказывает, дата без следа в файле — со слов исполнителя', async () => {
    expect((await ask('yes', [{ kind: 'quote', file: 'src/a.ts', quote: '}', status: 'claimed' }])).problem).toBeTruthy();
    expect((await ask('yes', [{ kind: 'quote', file: 'src/a.ts', quote: '});', status: 'claimed' }])).problem).toContain('короткая');
    const r = await ask('yes', [{ kind: 'record', file: 'src/a.ts', quote: 'const a = 1;', date: '2026-12-15', status: 'claimed' }], checkById('И1')!);
    expect(r.evidence[0]).toMatchObject({ status: 'claimed', note: 'Дата со слов исполнителя' });
  });
});

describe('форма', () => {
  const one = { id: 'Б4', verdict: 'да', why: 'w', exceptions: [], evidence: [{ kind: 'quote', file: './a.ts', line: 3, quote: 'q', commit: null, command: null, output: null, date: null, url: null, where: null }] };
  it('разбирает ответ и отбрасывает чужие номера', () => {
    const r = readAnswers({ run: 'r1', summary: 's', unreleased: null, answers: [one, one, { ...one, id: 'Я1' }] }, 'r1', [checkById('Б4')!]);
    expect(r.answers).toHaveLength(1);
    expect(r.answers[0]).toMatchObject({ verdict: 'yes', evidence: [{ file: 'a.ts', line: 3 }] });
  });
  it('чужой номер оценки не принимается', () => {
    expect(() => readAnswers({ run: 'x', answers: [] }, 'r1', [])).toThrow();
    expect(() => readAttacks({ run: 'x', attacks: [] }, 'r1')).toThrow();
  });
  it('все поля формы обязательны: этого требует строгий режим', () => {
    const walk = (s: Record<string, unknown>): void => {
      if (s.properties) {
        expect(s.required).toEqual(Object.keys(s.properties));
        expect(s.additionalProperties).toBe(false);
        Object.values(s.properties as object).forEach(walk);
      }
      if (s.items) walk(s.items as Record<string, unknown>);
    };
    walk(ANSWER_SCHEMA);
  });
});

describe('старение и второе мнение', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  it('герой тускнеет после 30 дней, только если были коммиты', () => {
    expect(isStale('2026-11-01T00:00:00Z', '2026-11-05T00:00:00Z', now)).toBe(true);
    expect(isStale('2026-11-01T00:00:00Z', '2026-10-05T00:00:00Z', now)).toBe(false);
    expect(isStale('2026-12-01T00:00:00Z', '2026-12-05T00:00:00Z', now)).toBe(false);
  });
  it('второе мнение нужно, когда ответ изменился, а файлы нет', () => {
    const before = answer('Б4', 'yes');
    expect(needsSecondOpinion(before, 'no', ['b.ts'], ['c.ts'])).toBe(true);
    expect(needsSecondOpinion(before, 'no', ['b.ts'], ['a.ts'])).toBe(false);
    expect(needsSecondOpinion(before, 'yes', [], [])).toBe(false);
    expect(needsSecondOpinion({ ...before, verdict: 'unknown' }, 'yes', [], [])).toBe(false);
    expect(needsSecondOpinion({ ...before, judge: { by: 'program' } }, 'no', [], [])).toBe(false);
  });
  it('спор решает второе мнение, причина записана', () => {
    const before = answer('Б4', 'yes');
    const next = answer('Б4', 'no', { at: '2026-12-21T00:00:00Z' });
    expect(settle(before, next, 'no')).toMatchObject({ verdict: 'no' });
    expect(settle(before, next, 'yes')).toMatchObject({ verdict: 'yes', at: next.at });
    expect(settle(before, next, null)).toMatchObject({ verdict: 'yes', at: before.at, second: expect.stringContaining('получить не вышло') as string });
    expect(settle(before, next, 'almost')).toMatchObject({ verdict: 'unknown', why: expect.stringContaining('три разных') as string });
  });
  it('ответ пользователя держится в оценке и уступает проверке сделанного задания', () => {
    const own = { ...answer('Б4', 'no'), judge: { by: 'user' as const }, before: answer('Б4', 'yes') };
    const now = answer('Б4', 'yes', { why: 'новое' });
    expect(accept(own, now)).toMatchObject({ verdict: 'no', judge: { by: 'user' }, before: { why: 'новое' } });
    expect(accept(own, now, true)).toEqual(now);
    expect(accept(own, answer('Б4', 'unknown'), true)).toMatchObject({ verdict: 'no', judge: { by: 'user' } });
    expect(accept({ ...own, verdict: 'yes' }, answer('Б4', 'no'), true).verdict).toBe('yes');
  });
});
