import { describe, expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { apply, track, trackRules } from '../src/app/apply.ts';
import { recount } from '../src/app/usage.ts';
import { kitOf } from '../src/core/checks.ts';
import { heroLevel } from '../src/core/levels.ts';
import { DAY, glue, growth, marked, recent, savedPath, split, type PathItem, type Step } from '../src/core/path.ts';
import { EMPTY_USAGE } from '../src/core/usage.ts';
import { savedChanges, type Compared } from '../src/core/cause.ts';
import type { Answer, Verdict } from '../src/core/types.ts';

const KIT = kitOf('app');

const NOW = Date.now();
const BY = { by: 'model', runner: 'claude', model: 'opus', effort: 'high' } as const;
const reply = (id: string, verdict: Verdict, more: Partial<Answer> = {}): Answer => ({ id, verdict, why: '', evidence: [{ kind: 'quote', file: 'src/a.ts', line: 1, quote: 'x', status: 'verified' }], judge: BY, at: new Date().toISOString(), checkVersion: 1, ...more });
const make = (more: Partial<Hero> = {}): Hero => ({ version: 1, id: 'hero-path', name: 'Демо', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [], createdAt: new Date(NOW).toISOString(), answers: {}, summaries: {}, unreleased: false, assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null, ...more });
const all = (stat: (typeof KIT.assessed)[number], verdict: Verdict): Answer[] => KIT.of(stat).filter((k) => k.by !== 'owner').map((k) => reply(k.id, verdict));
const O = { scene: false, note: 'Оценка', title: '' };
const seen = (ids: string[], changed: string[] | null): Map<string, Compared> => new Map(ids.map((id) => [id, { changed, old: true }]));
const level = (h: Hero): number | null => heroLevel(KIT, h.answers).level;
const sum = (h: Hero): number => growth(h.path, Date.now()).sum;
/** Герой, у которого всё уже оценено. */
const studied = (verdict: Verdict = 'no'): Hero => { const h = make(); for (const s of KIT.assessed) apply(h, all(s, verdict), { ...O, run: 'r0' }); return h; };

describe('путь героя', () => {
  it('оценка по одной характеристике — один шаг от начала, форма посреди неё — свой', () => {
    const h = make();
    for (const s of KIT.assessed.slice(0, 5)) { apply(h, all(s, 'yes'), { ...O, run: 'r1' }); recount(h, Date.now(), true, 'r1'); }
    expect(h.path).toHaveLength(1);
    expect(h.path[0]).toMatchObject({ from: null, to: level(h), note: 'Оценка', run: 'r1', items: [] });
    // Запуск помнит и каждая запись истории: по нему она находит своё событие.
    expect([h.changes.length, h.changes.every((c) => c.run === 'r1')]).toEqual([5, true]);
    h.usage = { ...EMPTY_USAGE, own: true } as unknown as Hero['usage'];
    track(h, { note: 'С ваших слов', said: 'form' }, () => { h.answers['И1'] = reply('И1', 'no'); });
    apply(h, all(KIT.assessed[5]!, 'no'), { ...O, run: 'r1' });
    expect(h.path.map((s) => s.note)).toEqual(['Оценка', 'С ваших слов', 'Оценка']);
    h.path.slice(1).forEach((s, i) => expect(s.from).toBe(h.path[i]!.to));
    expect(h.path.at(-1)!.to).toBe(level(h));
    // Первая проверка и слова владельца — не прогресс.
    expect(sum(h)).toBeLessThanOrEqual(0);
    expect(growth(h.path, Date.now()).grewAt).toBeNull();
  });

  it('правка кода засчитана, «неизвестно», которое прояснилось само, новые правила и чужое мнение — нет', () => {
    const h = studied('no');
    apply(h, [reply('И1', 'yes'), reply('И2', 'yes')], { ...O, run: 'r2', seen: seen(['И1', 'И2'], ['src/a.ts']) });
    const up = level(h)! - h.path[0]!.to!;
    expect([up > 0, sum(h)]).toEqual([true, up]);
    expect(h.path.at(-1)!.items.every((x) => x.own)).toBe(true);

    for (const [from, files, more] of [['unknown', ['src/a.ts'], {}], ['no', [], { judge: { ...BY, model: 'haiku' } }]] as const) {
      const x = studied('no');
      x.answers['И1'] = reply('И1', from);
      apply(x, [reply('И1', 'yes', more)], { ...O, run: 'r2', seen: seen(['И1'], [...files]) });
      expect([level(x)! > x.path[0]!.to!, sum(x)]).toEqual([true, 0]);
    }
    const r = studied('yes');
    trackRules(r, () => { r.answers['И1'] = reply('И1', 'unknown'); });
    expect([r.path.at(-1)!.note, sum(r)]).toEqual(['Новые условия', 0]);
  });

  it('задание засчитано и на незакоммиченном коде, и после новых правил, и из «неизвестно»', () => {
    for (const from of ['no', 'unknown'] as const) {
      const h = studied('no');
      h.answers['И1'] = reply('И1', from);
      apply(h, [reply('И1', 'yes', { base: null })], { ...O, note: 'Задание', title: 'Починить', quest: true, run: 'q1', seen: seen(['И1'], null), mine: new Set(['И1']) });
      expect(h.path.at(-1)).toMatchObject({ note: 'Задание', title: 'Починить', items: [{ check: 'И1', own: true }] });
      expect(sum(h)).toBe(level(h)! - h.path[0]!.to!);
      expect(sum(h)).toBeGreaterThan(0);
    }
  });

  it('секрет в названии на путь не попадает, длинное обрезается', () => {
    const h = studied('no');
    const key = `sk-ant-api03-${'a1B2c3D4'.repeat(12)}`; // leak-ok
    apply(h, [reply('И1', 'yes')], { ...O, title: `Убрать ${key} ${'х'.repeat(400)}`, run: 'q1' });
    expect(h.path.at(-1)!.title).not.toContain(key);
    expect(h.path.at(-1)!.title.length).toBeLessThanOrEqual(200);
  });

  it('уровень характеристики не сдвинулся, а героя сдвинулся: шаг записан и при втором запуске не повторяется', () => {
    let found = 0;
    for (const s of KIT.assessed) for (const k of KIT.of(s)) {
      const h = studied('yes');
      const was = [heroLevel(KIT, h.answers).stats[s].level, level(h)];
      const saved = trackRules(h, () => { h.answers[k.id] = reply(k.id, 'na'); h.answers['И1'] = reply('И1', 'almost'); });
      const now = [heroLevel(KIT, h.answers).stats[s].level, level(h)];
      if (was[1] === now[1]) continue;
      found += 1;
      expect([saved, h.path.at(-1)!.to, h.path.at(-1)!.items.length > 0]).toEqual([true, now[1], true]);
      expect([trackRules(h, () => undefined), h.path.length]).toEqual([false, 2]);
    }
    expect(found).toBeGreaterThan(0);
  });

  it('у старого героя путь начинается с нынешнего уровня; уровень сменился без нас — отдельный шаг', () => {
    const h = make({ answers: Object.fromEntries(all('ui', 'yes').map((a) => [a.id, a])) });
    expect(trackRules(h, () => undefined)).toBe(true);
    expect(h.path).toEqual([{ at: expect.any(String) as string, from: null, to: level(h), note: 'Новые условия', title: '', scale: 2, checked: expect.any(Number) as number, of: expect.any(Number) as number, items: [] }]);
    expect(trackRules(h, () => undefined)).toBe(false);
    h.answers['И1'] = reply('И1', 'no');
    expect(trackRules(h, () => undefined)).toBe(true);
    expect(h.path.at(-1)).toMatchObject({ from: h.path[0]!.to, to: level(h), items: [] });
    expect(sum(h)).toBe(0);
    // Не изучен — пути нет.
    const empty = make();
    expect([trackRules(empty, () => undefined), empty.path]).toEqual([false, []]);
  });

  it('пересчёт сразу после новых правил: вернулось — шага не было', () => {
    const h = studied('yes');
    trackRules(h, () => { h.answers['И1'] = reply('И1', 'unknown'); });
    expect(h.path).toHaveLength(2);
    apply(h, [reply('И1', 'yes')], { ...O, note: 'Пересчёт', rejoin: true });
    expect(h.path).toHaveLength(1);
  });
});

const step = (days: number, from: number | null, to: number, items: PathItem[] = [], more: Partial<Step> = {}): Step => ({ at: new Date(NOW - days * DAY).toISOString(), from, to, note: 'Оценка', title: '', of: 50, items, ...more });
const it1 = (check: string, from: Verdict, to: Verdict, own = false): PathItem => ({ check, from, to, cause: own ? 'code' : 'again', ...(own ? { own: true } : {}) });

describe('прогресс за месяц', () => {
  it('мигающая проверка считается один раз, упавшая — вычитается', () => {
    const [up, down, back] = [it1('И1', 'no', 'yes', true), it1('И1', 'yes', 'no'), it1('И1', 'no', 'yes')];
    const at = (...l: PathItem[]): number => growth([step(20, null, 20), ...l.map((x, i) => step(10 - i, x.to === 'yes' ? 20 : 22, x.to === 'yes' ? 22 : 20, [x]))], NOW).sum;
    expect([at(up), at(up, down), at(up, down, back), at(up, down, up), at(up, down, back, down, back)]).toEqual([2, 0, 2, 2, 2]);
    // Сломали то, что работало до нас, — минус; вернулось само — ноль.
    expect([at(it1('И1', 'yes', 'no', true)), at(it1('И1', 'yes', 'no', true), back)]).toEqual([-2, 0]);
  });
  it('в чистом шаге число равно разнице на линии, в смешанном — вклад работы', () => {
    expect(growth([step(5, null, 20), step(1, 20, 23, [it1('И1', 'no', 'yes', true)])], NOW).sum).toBe(3);
    expect(growth([step(5, null, 20), step(1, 20, 24, [it1('И1', 'no', 'yes', true), it1('И2', 'no', 'yes')])], NOW).sum).toBe(2);
  });
  it('откат и возврат вместе с другими ответами снимают и отдают ровно засчитанное: хвоста от округления нет', () => {
    const [up, down, back] = [{ ...it1('И8', 'no', 'yes', true), w: 3 }, { ...it1('И8', 'yes', 'no'), w: 3 }, { ...it1('И8', 'no', 'yes'), w: 3 }];
    const path = [step(5, null, 7), step(4, 7, 13, [up], { of: 46 }), step(3, 13, 38, [down, it1('И2', 'no', 'yes')], { of: 46 }), step(1, 38, 50, [back, it1('И3', 'no', 'yes')], { of: 46 })];
    expect([2, 3, 4].map((n) => growth(path.slice(0, n), NOW).sum)).toEqual([6, 0, 6]);
  });
  it('проверка мигает много раз: ошибка округления не копится', () => {
    const rounds = (up: Partial<ReturnType<typeof it1>>, own: boolean) => {
      let level = 13;
      const path = [step(20, null, 7), step(19, 7, 13, [{ ...it1('И8', 'no', 'yes', true), w: 3 }], { of: 46 })];
      const sums: number[] = [];
      for (let n = 0; n < 4; n++) {
        const [fall, rise] = [{ ...it1('И8', n ? up.to! : 'yes', 'no'), w: 3 }, { ...it1('И8', 'no', up.to!, own), w: 3 }];
        // Рядом каждый раз отвечают ещё на одну проверку: шаг смешанный, разницу уровней взять нельзя.
        path.push(step(18 - 2 * n, level, level + 1, [fall, it1(`П${n + 1}`, 'no', 'yes')], { of: 46 }));
        sums.push(growth(path, NOW).sum);
        path.push(step(17 - 2 * n, level + 1, level + 2, [rise, it1(`Д${n + 1}`, 'no', 'yes')], { of: 46 }));
        level += 2;
      }
      return sums;
    };
    expect(rounds({ to: 'almost' }, false)).toEqual([0, 0, 0, 0]);
    expect(rounds({ to: 'yes' }, false)).toEqual([0, 0, 0, 0]);
    expect(rounds({ to: 'yes' }, true)).toEqual([0, 0, 0, 0]);
  });
  it('в шаге, где одно починили, а другое сломали, остаток округления никому не достаётся', () => {
    const path = [step(5, null, 50), step(3, 50, 51, [{ ...it1('И2', 'no', 'yes', true), w: 2 }, { ...it1('И8', 'yes', 'almost', true), w: 3 }], { of: 137 }), step(1, 51, 56, [{ ...it1('И2', 'yes', 'no'), w: 2 }, it1('И3', 'no', 'yes')], { of: 137 })];
    // Осталось сломанное: половина проверки весом 3 из 137, с округлением — от −1 до 0.
    expect([0, -1]).toContain(growth(path, NOW).sum);
  });
  it('первая оценка характеристики в одном запуске с работой не засчитана', () => {
    const h = make();
    const [ui, ...rest] = KIT.assessed;
    apply(h, all(ui!, 'no'), { ...O, run: 'r0' });
    const start = level(h)!;
    apply(h, [reply('И1', 'yes')], { ...O, run: 'r1', seen: seen(['И1'], ['src/a.ts']) });
    const own = level(h)! - start;
    for (const s of rest) apply(h, all(s, 'yes'), { ...O, run: 'r1' });
    expect(h.path).toHaveLength(2);
    expect(level(h)! - start).toBeGreaterThan(50);
    // Пока проверено мало, одна проверка весит больше: засчитана её доля среди всего, что проверено в этом шаге.
    expect([sum(h) > 0, sum(h) <= own]).toEqual([true, true]);
  });
  it('заработанное раньше месяца внутри него не снимается и не возвращается', () => {
    const [up, down, back] = [it1('И1', 'no', 'yes', true), it1('И1', 'yes', 'no'), it1('И1', 'no', 'yes')];
    expect(growth([step(60, null, 20), step(40, 20, 22, [up]), step(1, 22, 20, [down])], NOW).sum).toBe(0);
    const again = growth([step(60, null, 20), step(40, 20, 22, [up]), step(35, 22, 20, [down]), step(1, 20, 22, [back])], NOW);
    expect([again.sum, again.grewAt]).toEqual([0, new Date(NOW - 40 * DAY).toISOString()]);
  });
  it('проверка задания, которая стала хуже по мнению модели, — не работа', () => {
    expect(marked([it1('И1', 'almost', 'no'), it1('И2', 'no', 'yes')], new Set(['И1', 'И2'])).map((x) => x.own)).toEqual([undefined, true]);
  });
  it('только последние 30 дней, у короткого пути — сколько он идёт', () => {
    const up = it1('И1', 'no', 'yes', true);
    const old = growth([step(60, null, 20), step(40, 20, 22, [up])], NOW);
    expect([old.sum, old.days, old.grewAt]).toEqual([0, 30, new Date(NOW - 40 * DAY).toISOString()]);
    expect(growth([step(5, null, 20), step(1, 20, 22, [up])], NOW)).toMatchObject({ sum: 2, days: 5 });
    expect(growth([], NOW)).toEqual({ sum: 0, days: 1, grewAt: null });
  });
  it('окну — три месяца и точка до них', () => {
    expect(recent([step(200, null, 1), step(120, 1, 2), step(80, 2, 3), step(1, 3, 4)], NOW).map((s) => s.to)).toEqual([2, 3, 4]);
    expect(recent([step(200, null, 1), step(120, 1, 2)], NOW).map((s) => s.to)).toEqual([2]);
    expect(recent([], NOW)).toEqual([]);
  });
  it('склейка: повторная проверка в том же деле — одна, вернувшаяся уходит', () => {
    const one = glue(step(2, 10, 12, [it1('И1', 'no', 'yes', true)]), step(1, 12, 11, [it1('И1', 'yes', 'almost')]))!;
    expect(one).toMatchObject({ from: 10, to: 11, items: [{ check: 'И1', from: 'no', to: 'almost', own: true }] });
    expect(glue(step(2, 10, 12, [it1('И1', 'no', 'yes')]), step(1, 12, 10, [it1('И1', 'yes', 'no')]))).toBeNull();
  });
});

describe('путь из файла', () => {
  it('испорченный шаг отбрасывается, целый остаётся', () => {
    const good = step(1, 10, 12, [it1('И1', 'no', 'yes', true)], { run: 'r' });
    const bad = [null, 1, {}, { ...good, at: 'вчера' }, { ...good, to: 101 }, { ...good, to: '<b>' }, { ...good, of: 0 }, { ...good, title: 'х'.repeat(300) }, { ...good, items: [{ check: 'И1', from: 'no', to: 'maybe', cause: 'code' }] }];
    expect(savedPath([...bad, good])).toEqual([good]);
    expect(savedPath([{ ...good, extra: 1, items: [{ check: 'И1', from: 'no', to: 'yes', cause: 'новая', own: 'да', x: 1 }] }])).toEqual([{ ...good, items: [{ check: 'И1', from: 'no', to: 'yes', cause: 'unsure' }] }]);
    expect([undefined, null, 'x', {}].map((x) => savedPath(x))).toEqual([[], [], [], []]);
    // Часы сбились: путь не теряется, но в прогресс будущее не идёт.
    const ahead = step(-20, 10, 12, [it1('И1', 'no', 'yes', true)]);
    expect(savedPath([ahead])).toEqual([ahead]);
    expect(growth([ahead], NOW)).toMatchObject({ sum: 0, days: 1 });
    // Лишнее при чтении не режем: его уносит в архив запись героя.
    expect(savedPath(Array.from({ length: 300 }, () => good))).toHaveLength(300);
  });

  it('старый путь без весов даёт прежний прогресс', () => {
    const at = new Date(NOW).toISOString();
    const item = (check: string, more: Partial<PathItem> = {}): PathItem => ({ check, from: 'no', to: 'yes', cause: 'code', own: true, ...more });
    const old: Step[] = [{ at, from: 20, to: 30, note: 'Задание', title: 'Тест', of: 10, items: [item('К4')] }];
    expect(savedPath(old)).toEqual(old);
    expect(growth(savedPath(old), NOW).sum).toBe(10);
  });
  it('сменился только вес: одна запись «новые условия», прогресса нет, второй запуск её не повторяет', () => {
    const h = studied('no');
    apply(h, [...all('tst', 'no'), reply('К4', 'yes')], { ...O, run: 'r2' });
    const real = heroLevel(KIT, h.answers).stats.tst.level!;
    // Уровень, который показывала прежняя версия с другими весами.
    h.changes.push({ at: new Date(NOW).toISOString(), stat: 'tst', from: 0, to: real - 1, note: 'Оценка' });
    h.path.push({ at: new Date(NOW).toISOString(), from: level(h), to: level(h)! - 1, note: 'Оценка', title: '', of: 1, items: [] });
    const [rows, steps, was] = [h.changes.length, h.path.length, sum(h)];
    trackRules(h, () => undefined);
    expect(h.changes).toHaveLength(rows + 1);
    expect(h.changes.at(-1)).toMatchObject({ stat: 'tst', from: real - 1, to: real, note: 'Новые условия', items: [] });
    expect([h.path.length, sum(h)]).toEqual([steps + 1, was]);
    expect(savedChanges(h.changes).at(-1)!.items).toEqual([]);
    trackRules(h, () => undefined);
    expect([h.changes.length, h.path.length]).toEqual([rows + 1, steps + 1]);
  });

  it('сдвиг по частям: сумма всегда равна ему, знаки у частей не выдуманы', () => {
    const at = new Date(NOW).toISOString();
    const it2 = (check: string, from: Verdict, to: Verdict, cause: PathItem['cause'], more: Partial<PathItem> = {}): PathItem => ({ check, from, to, cause, ...more });
    const s = (from: number, to: number, items: PathItem[], of = 50): Step => ({ at, from, to, note: 'Оценка', title: '', scale: 2, of, items });
    expect(split([s(47, 43, [it2('И1', 'no', 'yes', 'code', { own: true }), it2('А1', 'yes', 'no', 'again', { w: 3 })])], -4)).toEqual({ code: 2, model: -6 });
    // Задание сделали, а причину программа назвала иначе: это всё равно правка кода.
    expect(split([s(10, 12, [it2('И1', 'no', 'yes', 'unsure', { own: true })])], 2)).toEqual({ code: 2 });
    expect(split([s(40, 38, [it2('Б1', 'yes', 'almost', 'rules'), it2('Б2', 'yes', 'almost', 'said')])], -2)).toEqual({ rules: -1, you: -1 });
    // Впервые оценили характеристику: в списке проверок её нет.
    expect(split([s(40, 50, [it2('И1', 'no', 'yes', 'code')])], 10)).toEqual({ code: 2, rest: 8 });
    expect(split([s(40, 40, [])], 0)).toEqual({});
    for (let i = 0; i < 400; i += 1) {
      const list = Array.from({ length: 1 + (i % 7) }, (_, k) => it2(`И${k}`, (['yes', 'almost', 'no', 'unknown', 'na'] as const)[(i * 7 + k * 3) % 5]!, (['no', 'yes', 'almost', 'na', 'unknown'] as const)[(i + k * 2) % 5]!, (['code', 'again', 'rules', 'form', 'data'] as const)[(i * 3 + k) % 5]!, { w: 1 + (k % 3) }));
      const total = (i % 21) - 10;
      expect(Object.values(split([s(50, 50 + total, list, 30 + i)], total)).reduce((a, n) => a + n, 0)).toBe(total);
    }
  });
  it('настоящая оценка: части сходятся с уровнем, который показали', () => {
    const h = studied('almost');
    apply(h, [reply('И1', 'yes'), reply('И2', 'no', { judge: { ...BY, model: 'haiku' } })], { ...O, run: 'r2', seen: new Map([...seen(['И1'], ['src/a.ts']), ...seen(['И2'], [])]) });
    const s = h.path.at(-1)!;
    const parts = split([s], s.to! - s.from!);
    expect(parts.code).toBeGreaterThan(0);
    expect(parts.model).toBeLessThan(0);
    expect(parts.code! + parts.model! + (parts.rest ?? 0)).toBe(s.to! - s.from!);
  });
});
