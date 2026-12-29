import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { soften, trackRules, TRIFLES, worded } from '../src/app/apply.ts';
import type { Hero } from '../src/contract/state.ts';
import { reopened } from '../src/app/recheck.ts';
import { eased, judged, type Accepted } from '../src/core/accepted.ts';
import { accept, SPLIT } from '../src/core/change.ts';
import { kitOf } from '../src/core/checks.ts';
import { gate, heroLevel } from '../src/core/levels.ts';
import { again, COSTS, graded, isWound, rankOf, remembered, softened, twice, WAYS } from '../src/core/rank.ts';
import { tally, union, weigh, type RawProbe, without } from '../src/core/refute.ts';
import { HERO_TYPES, type Answer, type Check, type Cost, type Flaw, type Grade, type Probe, type Verdict, type Way } from '../src/core/types.ts';
import { hideSecrets } from '../src/facts/secrets.ts';
import { Store } from '../src/store/store.ts';
import { tmp } from './helpers.ts';

const KIT = kitOf('app');
/** Обязательная, необязательная и та, где хватает одного исключения. */
const [MUST, FREE] = [KIT.get('И8')!, KIT.get('И12')!];
/** Мелочь, если ничего не теряется. */
const SOFT = KIT.get('Н7')!;
const STRICT = KIT.get('Б11')!;
const AT = '2026-12-20T10:00:00.000Z';
const grade = (way: Way, cost: Cost, story = 'Закрыл окно и потерял запись'): Grade => ({ way, cost, story, v: 1 });
const at = (line: number, g?: Grade, more: Partial<Flaw> = {}): Flaw => graded({ what: `Место ${line}`, harm: false, file: 'src/a.ts', line, quote: `row${line}();`, ...(g ? { grade: g } : {}), ...more });
const minor = (line: number, more: Partial<Flaw> = {}): Flaw => at(line, grade('rare', 'trouble'), more);
const important = (line: number): Flaw => at(line, grade('fault', 'trouble'));
const critical = (line: number): Flaw => at(line, grade('work', 'loss'));
const FILE = Array.from({ length: 60 }, (_, i) => `row${i + 1}();`);
const reader = { lines: (f: string) => Promise.resolve(f === 'src/a.ts' ? FILE : null) } as Parameters<typeof weigh>[5];
const first = (check: Check, verdict: Verdict = 'yes', why = 'Готово.'): Answer => ({ id: check.id, verdict, why, evidence: [{ kind: 'quote', file: 'src/a.ts', line: 50, quote: 'row50();', status: 'verified' }], judge: { by: 'model', runner: 'claude', model: 'm', effort: 'high' }, at: AT, checkVersion: check.version });
const raw = (flaws: Flaw[], more: Partial<RawProbe> = {}): RawProbe => ({ id: 'x', outcome: flaws.length ? 'found' : 'clean', places: [{ file: 'src/a.ts', what: 'всё' }], flaws, fixed: [], why: '', ...more });
const probe = (more: Partial<Probe> = {}): Probe => ({ outcome: 'found', was: 'yes', places: ['src/a.ts'], flaws: [], ...more });
const count = (flaws: Flaw[], check = FREE, start = first(check), named = 0): Answer => tally(start, named, flaws.map((flaw) => ({ flaw, taken: false })), check, probe({ was: start.verdict }));

describe('таблица', () => {
  it('девять клеток', () => {
    const cells = WAYS.map((w) => COSTS.map((c) => rankOf(at(1, grade(w, c)))));
    expect(cells).toEqual([['critical', 'important', 'minor'], ['critical', 'important', 'minor'], ['important', 'minor', 'minor']]);
  });
  it('важности нет — важно, а опасное из старых ответов критично', () => {
    expect([rankOf(at(1)), rankOf({ ...at(1), harm: true })]).toEqual(['important', 'critical']);
  });
  it('названное потерей ниже важного не опускается; `harm` значит ровно «критично»', () => {
    const f = at(1, grade('work', 'cosmetic'), { loss: true });
    expect([rankOf(f), f.harm]).toEqual(['important', false]);
    expect([critical(1).harm, important(1).harm, at(1, grade('rare', 'loss')).harm]).toEqual([true, false, false]);
  });
  it('два упоминания одного места: берём важное, потеря не забывается', () => {
    const lost = at(1, grade('rare', 'loss'), { loss: true });
    expect(rankOf(twice(minor(1), critical(1)))).toBe('critical');
    expect(rankOf(twice(lost, minor(1)))).toBe('important');
    // Мелочь, которая ждёт подтверждения, помеху не заслоняет.
    expect(twice(minor(1, { floor: 'important' }), important(1)).grade).toEqual(important(1).grade);
    expect(twice(at(1, grade('work', 'trouble')), lost)).toMatchObject({ loss: true });
  });
});

describe('ответ по находкам', () => {
  it('четыре мелочи ответ не меняют и лежат отдельно', () => {
    const a = count([1, 2, 3, 4].map((n) => minor(n)));
    expect(a).toMatchObject({ verdict: 'yes', why: 'Готово.', probe: { outcome: 'clean', flaws: [] } });
    expect(a.probe!.minor).toHaveLength(4);
  });
  it('одна критичная — «нет»; важных до трёх — «почти», четыре — «нет»; мелочи рядом не считаются', () => {
    expect(count([critical(1), minor(2)]).verdict).toBe('no');
    expect(count([1, 2, 3].map(important)).verdict).toBe('almost');
    expect(count([...[1, 2, 3].map(important), ...[4, 5, 6].map((n) => minor(n))]).verdict).toBe('almost');
    expect(count([1, 2, 3, 4].map(important)).verdict).toBe('no');
  });
  it('где хватает одного исключения: важная даёт «нет», мелочь — нет', () => {
    expect([count([important(1)], STRICT).verdict, count([minor(1)], STRICT).verdict]).toEqual(['no', 'yes']);
  });
  it('«почти» становится «да», только если мелочью подтверждено каждое названное исключение', () => {
    const almost = first(FREE, 'almost', 'Готово. Кроме: два места.');
    expect(count([minor(1, { named: 1 }), minor(2, { named: 2 })], FREE, almost, 2)).toMatchObject({ verdict: 'yes', why: 'Готово.' });
    expect(count([minor(1, { named: 1 })], FREE, almost, 2).verdict).toBe('almost');
    // Мелочей две, но обе не о том, что назвал ответ.
    expect(count([minor(1), minor(2)], FREE, almost, 2).verdict).toBe('almost');
    expect(count([minor(1, { named: 1 }), important(2)], FREE, almost, 2).verdict).toBe('almost');
    // Своего доказательства у ответа нет — «да» не бывает.
    expect(count([minor(1, { named: 1 })], FREE, { ...almost, evidence: [] }, 1).verdict).toBe('almost');
  });
  it('находки сохранили не все: остались мелочи — «неизвестно», а не «да»', () => {
    const a = tally(first(FREE), 0, [{ flaw: minor(1), taken: false }], FREE, probe({ cut: 5 }));
    expect(a.verdict).toBe('unknown');
  });
  it('мелочь в обязательной проверке ждёт подтверждения: до него она важная', async () => {
    const { answer } = await weigh(first(MUST), 0, [], raw([minor(1)]), MUST, reader);
    expect(answer).toMatchObject({ verdict: 'almost', probe: { flaws: [{ floor: 'important' }] } });
    expect((await weigh(first(FREE), 0, [], raw([minor(1)]), FREE, reader)).answer).toMatchObject({ verdict: 'yes', probe: { minor: [{ line: 1 }] } });
  });
});

describe('новая оценка помнит важность', () => {
  it('о мелочи промолчали — она остаётся мелочью, и переспрашивать незачем', async () => {
    const w = await weigh(first(FREE), 0, [minor(1)], raw([]), FREE, reader);
    expect(w.problem).toBeUndefined();
    expect(w.answer).toMatchObject({ verdict: 'yes', probe: { minor: [{ line: 1 }] } });
  });
  it('потеря не бывает мелочью и в новой оценке, и после правки файла', () => {
    const was = at(1, grade('rare', 'loss'), { loss: true });
    for (const steady of [true, false]) expect(rankOf(again(was, minor(1), steady)), String(steady)).toBe('important');
    // Старое «опасно» и значило потерю.
    const old = again({ ...at(1), harm: true }, minor(1), true);
    expect(old).toMatchObject({ loss: true, floor: 'critical', harm: true });
  });
  it('на прежнем коде важность держится, поднять её может только потеря', () => {
    expect(rankOf(again(minor(1), important(1), true))).toBe('minor');
    expect(rankOf(again(important(1), minor(1), true))).toBe('important');
    expect(rankOf(again(minor(1), at(1, grade('work', 'loss'), { loss: true }), true))).toBe('critical');
  });
  it('файл менялся: поднимает сразу, а понижение ждёт подтверждения', () => {
    expect(rankOf(again(minor(1), important(1), false))).toBe('important');
    const down = again(critical(1), minor(1), false);
    expect([rankOf(down), down.floor]).toEqual(['critical', 'critical']);
    // Промолчали о важности — остаётся прежняя.
    expect(rankOf(again(critical(1), at(1), false))).toBe('critical');
  });
  it('решение устарело: возвращается важность поиска, а мелочь снова подтверждают', () => {
    const recheck = { harm: false, why: 'Есть копия', file: 'src/a.ts', grade: grade('rare', 'cosmetic') };
    expect(rankOf(reopened({ ...important(1), recheck }, ['src/a.ts']))).toBe('important');
    expect(reopened({ ...minor(1), recheck }, ['src/a.ts'])).toMatchObject({ floor: 'important' });
    expect(reopened({ ...important(1), recheck }, [])).toHaveProperty('recheck');
    expect(reopened({ ...at(1), recheck: { harm: false, why: 'Есть копия' } }, ['src/a.ts'])).toMatchObject({ harm: true });
  });
});

describe('ранение', () => {
  const said = (flaws: Flaw[]): Answer => ({ ...first(MUST, 'no'), probe: probe({ flaws }) });
  it('«нет» только из-за важных — не ранение, но отдавать рано; критичная, без мест или без важности — ранение', () => {
    const many = said([1, 2, 3, 4].map(important));
    expect([isWound(MUST, many), isWound(MUST, said([critical(1)])), isWound(MUST, said([])), isWound(MUST, said([at(1)]))]).toEqual([false, true, true, true]);
    expect(isWound(FREE, said([critical(1)]))).toBe(false);
    const answers = { [MUST.id]: many };
    const l = heroLevel(KIT, answers);
    expect([l.wounds, l.failed]).toEqual([[], [MUST.id]]);
    const g = gate(KIT, answers);
    expect([g.no.map((c) => c.id), g.wounds]).toEqual([[MUST.id], []]);
  });
  it('старый ответ: тот же ответ, уровень и ранение', () => {
    const old = said([{ ...at(1), harm: true }, at(2)]);
    expect(tally(first(MUST), 0, union(old.probe!), MUST, old.probe!).verdict).toBe('no');
    expect(isWound(MUST, old)).toBe(true);
    expect(judged(old, [], MUST)).toBe(old);
  });
});

describe('помеха без потери — мелочь', () => {
  const soft = (f: Flaw): Flaw => softened(f, SOFT);
  it('только у трёх проверок приложения, и ни одна из них не обязательная', () => {
    const marked = HERO_TYPES.map((t) => kitOf(t).checks.filter((c) => c.soft).map((c) => c.id));
    expect(marked).toEqual([['И3', 'С3', 'Н7'], [], [], [], []]);
    expect(KIT.checks.filter((c) => c.soft && c.wound)).toEqual([]);
  });
  it('помеха — мелочь, а потеря, критичное и находка без оценки остаются как были', () => {
    expect(rankOf(soft(important(1)))).toBe('minor');
    expect(rankOf(soft({ ...important(1), floor: 'important' }))).toBe('minor');
    const kept = [critical(1), at(1), { ...at(1), harm: true }, at(1, grade('rare', 'loss')), at(1, grade('work', 'trouble'), { loss: true }), { ...important(1), floor: 'critical' as const }];
    expect(kept.map((f) => rankOf(soft(f)))).toEqual(kept.map(rankOf));
    expect(rankOf(softened(soft(important(1)), FREE))).toBe('important');
  });
  it('новая находка получает метку при приёме, и подтверждать мелочь незачем', async () => {
    const { answer } = await weigh(first(SOFT), 0, [], raw([important(1), critical(2)]), SOFT, reader);
    expect(answer).toMatchObject({ verdict: 'no', probe: { flaws: [{ line: 2 }], minor: [{ line: 1, soft: true }] } });
    expect(again(soft(at(1)), soft(important(1)), false)).not.toHaveProperty('floor');
    expect(again(soft(critical(1)), soft(important(1)), false)).toMatchObject({ floor: 'critical', harm: true });
    expect(reopened(soft({ ...important(1), recheck: { harm: false, why: 'x', grade: grade('work', 'trouble') } }), ['src/a.ts'])).not.toHaveProperty('floor');
  });
  it('старый ответ пересчитан и под словом человека, а решённое не находками остаётся', () => {
    const old = count([important(1), important(2)], SOFT);
    expect(old.verdict).toBe('almost');
    const now = eased(old, [], SOFT);
    expect(now).toMatchObject({ verdict: 'yes', at: old.at, judge: old.judge, probe: { outcome: 'clean', flaws: [], minor: [{ line: 1 }, { line: 2 }] } });
    expect(eased(now, [], SOFT)).toBe(now);
    const word: Answer = { ...first(SOFT, 'no'), judge: { by: 'user' }, probe: old.probe!, before: old };
    expect(eased(word, [], SOFT)).toMatchObject({ verdict: 'no', probe: { flaws: [] }, before: { verdict: 'yes' } });
    const split = eased({ ...old, verdict: 'unknown', second: SPLIT }, [], SOFT);
    expect(split).toMatchObject({ verdict: 'unknown', probe: { flaws: [], minor: [{ line: 1 }, { line: 2 }] } });
    // На чём держалось «да», в старом ответе не сохранили.
    const { first: _, ...bare } = old.probe!;
    expect(eased({ ...old, evidence: [], probe: bare }, [], SOFT).verdict).toBe('unknown');
  });
  it('герой при запуске: уровень вырос по причине «правила», задание из одних мелочей закрыто, второй раз менять нечего', () => {
    const old = count([important(1)], SOFT);
    const quest = { id: 'q-1', plan: { key: 'Н7', checks: ['Н7'], title: 'т', why: '', wound: false, gains: [] }, text: 'т', state: 'sent', openedAt: AT, places: { Н7: [important(1)] } };
    const h = { id: 'h', type: 'app', stage: 'all', off: [], answers: { Н7: old }, tasks: [quest], changes: [], path: [{ at: AT, from: null, to: 1, note: 'Оценка', title: '', scale: 2, checked: 1, of: 1, items: [] }], scenes: [], accepted: [], objections: [{ check: 'Н7', version: 1, flaw: important(1), kind: 'meant', why: 'x', at: AT, agent: 'a' }] } as unknown as Hero;
    expect(trackRules(h, () => undefined)).toBe(true);
    expect(h.answers['Н7']).toMatchObject({ verdict: 'yes', judge: old.judge });
    expect(h.tasks[0]).toMatchObject({ state: 'done', reason: TRIFLES, places: { Н7: [{ soft: true }] } });
    expect(h.objections).toBeUndefined();
    expect(h.changes.flatMap((c) => c.items ?? []).every((x) => x.cause === 'rules')).toBe(true);
    const text = JSON.stringify(h);
    expect([trackRules(h, () => undefined), soften(h), JSON.stringify(h)]).toEqual([false, false, text]);
  });
});

describe('принятое', () => {
  it('принятая мелочь остаётся в «Вы приняли», а возвращённая уходит в мелочи', () => {
    const near = { rows: ['row1();'], up: null, down: 'row2();' };
    const flaw = minor(1, { near });
    const taken: Accepted = { check: FREE.id, version: FREE.version, flaw, kind: 'meant', why: 'Так задумано', at: AT };
    const a = tally(first(FREE), 0, [{ flaw, taken: true }, { flaw: important(9), taken: false }], FREE, probe());
    expect(a).toMatchObject({ verdict: 'almost', probe: { taken: [{ flaw: { line: 1 } }], flaws: [{ line: 9 }] } });
    expect(a.probe).not.toHaveProperty('minor');
    const back = judged(a, [], FREE);
    expect(back).toMatchObject({ verdict: 'almost', probe: { minor: [{ line: 1 }], flaws: [{ line: 9 }] } });
    expect(back.probe).not.toHaveProperty('taken');
    const alone = tally(first(FREE), 0, [{ flaw, taken: true }], FREE, probe());
    expect(judged(alone, [taken], FREE).verdict).toBe('yes');
    expect(judged(alone, [], FREE)).toMatchObject({ verdict: 'yes', probe: { outcome: 'clean', minor: [{ line: 1 }] } });
  });
});

describe('хранение', () => {
  it('ключ в мелочи и в сценарии скрыт', () => {
    const key = `sk-ant-api03-${'a1B2'.repeat(20)}`; // leak-ok: выдуманный
    const dirty = minor(1, { quote: `const k = "${key}";`, grade: grade('rare', 'trouble', `Увидел ${key}`), recheck: { harm: false, why: 'x', grade: grade('rare', 'trouble', `Опять ${key}`) } });
    const p = worded({ ...first(FREE), probe: probe({ minor: [dirty], flaws: [dirty] }) }, hideSecrets).probe!;
    expect(JSON.stringify(p)).not.toContain(key);
    expect(p.minor).toHaveLength(1);
  });
  it('негодная важность из файла отпадает одна, без находки', async () => {
    const dir = tmp();
    mkdirSync(join(dir, 'heroes'), { recursive: true });
    const flaws = [{ ...minor(1), grade: { way: 'work', cost: 'ерунда', story: 'x', v: 1 } }, { ...minor(2), grade: { ...grade('rare', 'trouble'), v: 9 } }, minor(3)];
    const a = { ...first(FREE), probe: { ...probe(), flaws, minor: [minor(4), 'мусор', { what: 1 }] }, known: [flaws[1], 'мусор'] };
    writeFileSync(join(dir, 'heroes', 'hero-one.json'), JSON.stringify({ version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [], createdAt: AT, answers: { [FREE.id]: a }, tasks: [{ id: 'q-1', plan: { key: FREE.id, checks: [FREE.id], title: 'т', why: '', wound: false, gains: [] }, text: '', state: 'sent', openedAt: AT, base: {}, places: { [FREE.id]: [flaws[0]] } }], objections: [{ check: FREE.id, version: 1, flaw: flaws[0], kind: 'meant', why: 'Так', at: AT, agent: 'codex' }] }));
    const [h] = await new Store(dir).heroes();
    const p = h!.answers[FREE.id]!.probe!;
    expect(p.flaws.map((f) => [f.line, f.grade?.cost])).toEqual([[1, undefined], [2, undefined], [3, 'trouble']]);
    expect(p.minor).toHaveLength(1);
    const rest = [h!.answers[FREE.id]!.known, h!.tasks[0]!.places![FREE.id], h!.objections!.map((o) => o.flaw)];
    expect(rest.map((l) => [l!.length, l![0]!.grade])).toEqual([[1, undefined], [1, undefined], [1, undefined]]);
  });
  it('место под ответом помечено принятым, пока человек его не вернул; у прежних файлов пометка появляется при чтении', async () => {
    const own: Answer = { ...first(FREE, 'no'), known: [critical(1)] };
    const taken: Accepted = { check: FREE.id, version: own.checkVersion, flaw: critical(1), kind: 'meant', why: 'Так', at: AT };
    const a = judged(own, [taken], FREE);
    expect(a.known).toMatchObject([{ agreed: true }]);
    expect(remembered(a)).toEqual([]);
    expect(remembered(judged(a, [], FREE))).toHaveLength(1);
    const dir = tmp();
    mkdirSync(join(dir, 'heroes'), { recursive: true });
    writeFileSync(join(dir, 'heroes', 'hero-one.json'), JSON.stringify({ version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [], createdAt: AT, answers: { [FREE.id]: own }, accepted: [taken] }));
    const [h] = await new Store(dir).heroes();
    expect(h!.answers[FREE.id]!.known).toMatchObject([{ agreed: true }]);
  });
  it('слово человека сверху: места под ним — нынешние места программы', () => {
    const now = count([important(1)]);
    const word: Answer = { ...first(FREE, 'almost'), judge: { by: 'user' }, probe: probe({ flaws: [critical(9)] }), known: [critical(8)], before: first(FREE) };
    const a = accept(word, now);
    expect(a).toMatchObject({ verdict: 'almost', judge: { by: 'user' }, probe: { flaws: [{ line: 1 }] }, before: { probe: { flaws: [{ line: 1 }] } } });
    expect(a).not.toHaveProperty('known');
  });
  it('в силе ничего, кроме мелочи, а рядом принятое — поиск считается чистым', () => {
    expect(tally(first(FREE), 0, [{ flaw: minor(1), taken: false }, { flaw: important(5), taken: true }], FREE, probe()).probe).toMatchObject({ outcome: 'clean', minor: [{ line: 1 }] });
  });
  it('сняли единственную находку: строгая проверка и больше трёх названных исключений «почти» не дают', () => {
    for (const [check, named] of [[STRICT, 1], [FREE, 5]] as const) {
      const start = first(check, 'almost');
      const a = count([important(1)], check, start, named);
      expect(without(a, a.probe!.flaws, start, named, check).verdict).toBe('no');
    }
  });
});
