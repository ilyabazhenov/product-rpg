import { describe, expect, it } from 'vitest';
import { causeOf, explain, headline, join, savedChanges, trim, type Change, type ChangeItem, type Compared } from '../src/core/cause.ts';
import { OUTDATED, SPLIT } from '../src/core/change.ts';
import { kitOf } from '../src/core/checks.ts';
import { statLevel } from '../src/core/levels.ts';
import { graded, isMinor } from '../src/core/rank.ts';
import type { Answer, Answers, Cost, Flaw, Judge, Probe, Verdict, Way } from '../src/core/types.ts';

const KIT = kitOf('app');

const model: Judge = { by: 'model', runner: 'claude', model: 'm1', effort: 'high' };
const program: Judge = { by: 'program' };
const a = (verdict: Verdict, more: Partial<Answer> = {}): Answer => ({ id: 'Б3', verdict, why: '', evidence: [{ kind: 'quote', file: 'a.ts', status: 'verified' }], judge: model, at: '2026-12-01T10:00:00.000Z', checkVersion: 1, ...more });
const probe = (outcome: Probe['outcome'], was: Verdict, quotes: string[] = []): Partial<Answer> => ({ probe: { outcome, was, places: [], flaws: quotes.map((quote) => ({ what: 'дыра', harm: true, file: 'a.ts', quote })) } });
/** Ответ с местами: важность каждого — по двум словам. */
const ranked = (verdict: Verdict, was: Verdict, list: [string, Way, Cost][]): Answer => {
  const flaws = list.map(([quote, way, cost]): Flaw => graded({ what: 'дыра', harm: false, file: 'a.ts', quote, grade: { way, cost, story: 'Потерял запись', v: 1 } }));
  const minor = flaws.filter(isMinor);
  return a(verdict, { probe: { outcome: 'found', was, places: [], flaws: flaws.filter((f) => !isMinor(f)), ...(minor.length ? { minor } : {}) } });
};
const facts: Partial<Answer> = { evidence: [{ kind: 'quote', file: 'productrpg-facts/releases.md', status: 'verified' }] };
const sized = (verdict: Verdict, output: string): Answer => a(verdict, { judge: program, evidence: [{ kind: 'measure', command: 'замер', output, status: 'verified' }] });
const same: Compared = { changed: [], old: true };
const near: Compared = { changed: ['a.ts'], old: true };

describe('причина нового ответа', () => {
  it.each<[string, Answer | undefined, Answer | undefined, string, Compared?, boolean?]>([
    ['модель передумала на том же коде', a('yes'), a('no'), 'again'],
    ['«нет» стало «почти» с безобидным исключением', a('no'), a('almost', probe('found', 'yes', ['q'])), 'again'],
    ['было «неизвестно»', a('unknown'), a('almost', probe('found', 'yes', ['q'])), 'learned'],
    ['исключений раньше не искали', a('yes'), a('no', probe('found', 'yes', ['q'])), 'search'],
    ['прошлый поиск сорвался', a('yes', probe('skipped', 'yes')), a('no', probe('found', 'yes', ['q'])), 'search'],
    ['прошлый поиск был', a('yes', probe('clean', 'yes')), a('no', probe('found', 'yes', ['q'])), 'missed'],
    ['место стало мелочью, файл при этом правили', a('almost', probe('found', 'yes', ['q'])), ranked('yes', 'yes', [['q', 'rare', 'trouble']]), 'rank', near],
    ['одно место стало мелочью, другое исправили', a('no', probe('found', 'yes', ['q', 'w'])), ranked('yes', 'yes', [['q', 'rare', 'trouble']]), 'code', near],
    ['то же место назвали потерей', ranked('almost', 'yes', [['q', 'work', 'trouble']]), ranked('no', 'yes', [['q', 'work', 'loss']]), 'rank'],
    ['важность выросла, но нашли и новое', ranked('almost', 'yes', [['q', 'work', 'trouble']]), ranked('no', 'yes', [['q', 'work', 'loss'], ['w', 'work', 'loss']]), 'missed'],
    ['«почти» держалось на мелочах', a('almost', probe('clean', 'almost')), ranked('yes', 'almost', [['q', 'rare', 'trouble']]), 'rank'],
    ['то же исключение назвали опасным', a('almost', probe('found', 'yes', ['q'])), a('no', probe('found', 'yes', ['q'])), 'again'],
    ['рядом с давней дырой поправили код', a('yes'), a('no', probe('found', 'yes', ['q'])), 'search', near],
    ['дыра появилась с правкой', a('yes'), a('no', probe('found', 'yes', ['q'])), 'code', { changed: ['a.ts'], old: false }],
    ['починили', a('no'), a('yes'), 'code', near],
    ['«почти» у строгой проверки', a('almost'), a('no'), 'strict', same, true],
    ['строгая проверка выросла', a('almost'), a('yes'), 'again', same, true],
    ['три разных ответа', a('almost'), a('unknown', { second: SPLIT }), 'split', same, true],
    ['нет сети или чатов', a('yes'), a('unknown'), 'lost'],
    ['расчёт программы, правка в стороне', a('yes', { judge: program }), a('no', { judge: program }), 'data', { changed: ['z.ts'], old: true }],
    ['расчёт программы, правка в его файле', a('yes', { judge: program }), a('no', { judge: program }), 'code', near],
    ['расчёт назвал файл в замере', sized('no', '4000 src/big.ts'), sized('yes', '300 src/ok.ts'), 'code', { changed: ['src/big.ts'], old: true }],
    ['расчёт файлов не назвал, код менялся', sized('no', '9 из 90 строк'), sized('yes', '1 из 90 строк'), 'unsure', { changed: ['z.ts'], old: true }],
    ['расчёт файлов не назвал, код прежний', sized('yes', 'пакет 1.2'), sized('no', 'пакет 1.2'), 'data'],
    ['обновили библиотеку', sized('no', 'пакет 1.2'), sized('yes', 'пакет 1.3'), 'code', { changed: ['package-lock.json'], old: true, near: true }],
    ['библиотеки не трогали, базу пополнили', sized('yes', 'пакет 1.2'), sized('no', 'пакет 1.2'), 'data', { changed: ['z.ts'], old: true, near: false }],
    ['исключение есть, а прежнего кода не видно', a('yes', probe('clean', 'yes')), a('no', probe('found', 'yes', ['q'])), 'unsure', { changed: null, old: true }],
    ['то же исключение процитировали длиннее', a('almost', probe('found', 'yes', ['export const quiet'])), a('no', probe('found', 'yes', ['export const quiet = (a)'])), 'again'],
    ['только подготовленные данные', a('no', facts), a('yes', facts), 'unsure'],
    ['сравнить не с чем', a('no'), a('yes'), 'unsure', { changed: null, old: true }],
    ['другая модель', a('no'), a('yes', { judge: { ...model, model: 'm2' } }), 'judge'],
    ['испытание', a('no'), a('yes', { judge: { by: 'trial' } }), 'trial'],
    ['задание доказало то, с чем спорили', a('no', { judge: { by: 'user' }, before: a('yes') }), a('yes'), 'proved'],
    ['условия сменились при запуске', a('yes', { judge: program }), a('unknown', { why: OUTDATED, judge: program, checkVersion: 2 }), 'rules'],
    ['пересчитали по новым условиям', a('unknown', { why: OUTDATED, judge: program, checkVersion: 2 }), a('yes', { judge: program, checkVersion: 2 }), 'rules'],
    ['условия сменились под словом пользователя', a('no', { judge: { by: 'user' }, before: a('unknown', { why: OUTDATED }) }), a('yes'), 'rules'],
    ['ответа раньше не было', undefined, a('yes'), 'learned'],
    ['ответа не стало', a('yes'), undefined, 'lost'],
  ])('%s', (_, was, now, cause, seen = same, strict = false) => {
    expect(causeOf(was, now, { strict }, seen)).toBe(cause);
  });
});

const ids = KIT.of('sec').map((c) => c.id);
const sec = (list: Verdict[], more: Record<string, Partial<Answer>> = {}): Answers => Object.fromEntries(ids.map((id, i) => [id, a(list[i]!, { id, ...more[id] })]));
const seen = (one: Compared): Map<string, Compared> => new Map(ids.map((id) => [id, one]));
const WAS: Verdict[] = ['yes', 'yes', 'yes', 'yes', 'almost', 'no', 'almost', 'almost'];
const NOW: Verdict[] = ['yes', 'yes', 'no', 'no', 'almost', 'no', 'unknown', 'no'];

describe('изменение характеристики', () => {
  it('код не менялся, а уровень упал с 7 до 3: проверка стала строже', () => {
    const [was, now] = [sec(WAS), sec(NOW, { Б3: probe('found', 'yes', ['q']), Б4: probe('found', 'yes', ['w']), Б8: { second: SPLIT } })];
    expect([statLevel(KIT, 'sec', was).level, statLevel(KIT, 'sec', now).level]).toEqual([7, 3]);
    const x = explain(KIT, 'sec', was, now, seen(same));
    expect(x.code).toBe('same');
    expect(x.items!.map((i) => [i.check, i.cause])).toEqual([['Б3', 'search'], ['Б4', 'search'], ['Б8', 'split'], ['Б9', 'strict']]);
    expect(headline({ from: 7, to: 3, ...x })).toEqual({ causes: ['search'], wait: false, count: 3, total: 4 });
  });

  it('о коде говорим, только когда сравнили все сменившиеся ответы', () => {
    const [was, now] = [sec(WAS), sec(NOW)];
    expect(explain(KIT, 'sec', was, now, seen({ changed: ['z.ts'], old: true })).code).toBe('apart');
    expect(explain(KIT, 'sec', was, now, seen(near)).code).toBe('touched');
    expect(explain(KIT, 'sec', was, now, new Map([...seen(same), ['Б8', { changed: null, old: true }]])).code).toBeUndefined();
    expect(explain(KIT, 'sec', was, now, seen(same), 'said')).toEqual({ items: expect.arrayContaining([{ check: 'Б3', from: 'yes', to: 'no', cause: 'said' }]) as ChangeItem[] });
  });

  it('на каких файлах держится расчёт, неизвестно — «не в этих местах» не говорим', () => {
    const [was, now] = [{ ...sec(WAS), Б2: { ...sized('yes', 'x 1'), id: 'Б2' } }, { ...sec(WAS), Б2: { ...sized('no', 'x 1'), id: 'Б2' } }];
    const by = (one: Compared): unknown => explain(KIT, 'sec', was, now, new Map([['Б2', one]])).code;
    expect([by({ changed: ['z.ts'], old: true }), by({ changed: ['z.ts'], old: true, near: false }), by({ changed: ['go.sum'], old: true, near: true }), by(same)]).toEqual([undefined, 'apart', 'touched', 'same']);
  });

  it('первая оценка причины не требует, «не подходит» — требует', () => {
    expect(explain(KIT, 'sec', {}, sec(NOW))).toEqual({});
    const none = sec(ids.map(() => 'na' as const));
    const gone = explain(KIT, 'sec', sec(NOW), none, seen(same));
    expect(gone.items).toHaveLength(ids.length);
    expect(headline({ from: 3, to: null, ...gone }).count).toBeGreaterThan(0);
    expect(explain(KIT, 'sec', none, sec(NOW), seen(same)).items).toHaveLength(ids.length);
  });

  const item = (cause: ChangeItem['cause'], from: Verdict, to: Verdict): ChangeItem => ({ check: 'Б1', from, to, cause });
  it('заголовок берёт только то, что двигало уровень в ту же сторону', () => {
    expect(headline({ from: 5, to: 6, items: [item('strict', 'almost', 'no'), item('code', 'no', 'yes'), item('code', 'no', 'yes')] })).toMatchObject({ causes: ['code'], count: 2, total: 3 });
    expect(headline({ from: 6, to: 4, items: [item('code', 'yes', 'no'), item('again', 'yes', 'almost')] })).toMatchObject({ causes: ['code', 'again'], count: 2 });
    // Слабую проверку сняли как неподходящую — средний уровень вырос.
    expect(headline({ from: 5, to: 6, items: [item('again', 'no', 'na')] })).toMatchObject({ causes: ['again'] });
    expect(headline({ from: 5, to: 4 })).toMatchObject({ causes: ['unsure'], total: 0 });
  });

  it('смена условий: ждём новой оценки; пересчёт сразу после неё сливается с ней', () => {
    const row = (from: number, to: number, items: ChangeItem[]): Change => ({ at: 'x', stat: 'sec', from, to, note: '', items });
    const drop = row(8, 7, [item('rules', 'yes', 'unknown')]);
    expect(headline(drop)).toMatchObject({ causes: ['rules'], wait: true });
    expect(join(drop, row(7, 8, [item('rules', 'unknown', 'yes')]))).toBeNull();
    const joined = join(row(8, 6, [item('rules', 'yes', 'unknown'), { ...item('rules', 'yes', 'unknown'), check: 'Б2' }]), row(6, 7, [item('rules', 'unknown', 'yes'), { ...item('rules', 'unknown', 'no'), check: 'Б2' }]));
    expect(joined).toMatchObject({ from: 8, to: 7, items: [{ check: 'Б2', from: 'yes', to: 'no', cause: 'rules' }] });
    expect(headline(joined!).wait).toBe(false);
  });

  it('записей не больше двухсот, причины целы у каждой', () => {
    const row = (i: number): Change => ({ at: String(i), stat: i === 0 ? 'ui' : 'sec', from: 1, to: 2, note: '', code: 'same', items: [item('again', 'no', 'yes')] });
    const list = trim(Array.from({ length: 220 }, (_, i) => row(i)));
    expect([list.length, list[0]!.at]).toEqual([200, '20']);
    expect(list.every((c) => c.items && c.code)).toBe(true);
  });

  it('номер запуска из файла: непонятный отбрасываем, запись остаётся', () => {
    const row = { at: 'x', stat: 'sec', from: 6, to: 3, note: 'Оценка' };
    expect(savedChanges([{ ...row, run: 'assess-1' }, { ...row, run: 5 }, { ...row, run: 'я'.repeat(61) }])).toEqual([{ ...row, run: 'assess-1' }, row, row]);
  });

  it('история из файла: испорченная причина не мешает записи, незнакомая — «не узнать»', () => {
    const row = { at: 'x', stat: 'sec', from: 6, to: 3, note: 'Оценка' };
    const good = { check: 'Б3', from: 'yes', to: 'no', cause: 'search' };
    expect(savedChanges('мусор')).toEqual([]);
    expect(savedChanges([row, { ...row, stat: 'нет такой' }, { ...row, from: '6' }, null, { ...row, to: 1e9 }])).toEqual([row]);
    expect(savedChanges([{ ...row, code: 'x', items: [good, { check: 'Б4' }] }, { ...row, items: 5 }])).toEqual([row, row]);
    expect(savedChanges([{ ...row, code: 'same', items: [{ ...good, cause: 'из будущего', extra: 1 }] }])).toEqual([{ ...row, code: 'same', items: [{ ...good, cause: 'unsure' }] }]);
  });
});
