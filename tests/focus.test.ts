import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptFlaw, returnFlaw } from '../src/app/accept.ts';
import { apply, put } from '../src/app/apply.ts';
import { closedTo } from '../src/app/submit.ts';
import { focusNow, openTasks, rowOf } from '../src/app/tasks.ts';
import type { Hero, Quest } from '../src/contract/state.ts';
import { NOTES } from '../src/core/cause.ts';
import { kitFor, kitOf } from '../src/core/checks.ts';
import { choices, chosen, TOP, type Focus, type FocusRow } from '../src/core/focus.ts';
import { graded, isMinor } from '../src/core/rank.ts';
import type { Answer, Answers, Cost, Flaw, Verdict, Way } from '../src/core/types.ts';
import { Store } from '../src/store/store.ts';
import { tmp } from './helpers.ts';

const KIT = kitOf('app');
const AT = '2026-12-20T10:00:00.000Z';
const at = (line: number, way: Way = 'work', cost: Cost = 'trouble', more: Partial<Flaw> = {}): Flaw => graded({ what: `Место ${line}`, harm: false, file: 'src/a.ts', line, quote: `row${line}();`, grade: { way, cost, story: `Случай ${line}`, v: 1 }, near: { rows: [`row${line}();`], up: `up${line}`, down: `down${line}` }, ...more });
const loss = (line: number, sure = true): Flaw => at(line, 'work', 'loss', sure ? { recheck: { harm: true, why: 'Копии нет' } } : {});
const said = (id: string, verdict: Verdict, flaws: Flaw[] = []): Answers => {
  const small = flaws.filter(isMinor);
  return { [id]: { id, verdict, why: `Причина ${id}`, evidence: [{ kind: 'quote', file: 'src/a.ts', quote: 'x', status: 'verified' }], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version, ...(flaws.length ? { probe: { outcome: 'found', was: 'yes', places: [], first: { why: 'Всё сделано', evidence: [{ kind: 'quote', file: 'src/a.ts', quote: 'x', status: 'verified' }], named: 0 }, flaws: flaws.filter((f) => !isMinor(f)), ...(small.length ? { minor: small } : {}) } } : {}) } };
};
const [A, B, C] = KIT.checks.filter((c) => c.hunt && !c.wound && !c.soft && !c.chats && c.by === 'model' && !c.release).map((c) => c.id) as [string, string, string];
const all: Answers = Object.assign({}, ...KIT.checks.map((c) => said(c.id, 'yes'))) as Answers;
const hero = (answers: Answers, more: Partial<Hero> = {}): Hero => ({ version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [], createdAt: AT, assessedAt: AT, answers: structuredClone({ ...all, ...answers }), readers: ['claude'], runs: [], assessedHeads: {}, summaries: {}, unreleased: false, changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, chats: true, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null, ...more });
/** Модель назвала эти места: по строкам. */
const pick = (h: Hero, ...lines: number[]): Focus => { const list = choices(kitFor(h), h, false); return chosen(list, lines.map((l) => list.findIndex((c) => c.flaw?.line === l) + 1), AT); };
const picked = (answers: Answers, ...lines: number[]): Hero => { const h = hero(answers); h.focus = pick(h, ...lines); return h; };
const short = (rows: FocusRow[]): string[] => rows.map((r) => `${r.plan.key}:${Object.values(r.places ?? {}).flat().map((f) => f.line).join(',') || 'всё'}${r.marks.length ? ` ${r.marks.join(' ')}` : ''}${r.link ? ' →' : ''}`);
const see = (h: Hero) => { const f = focusNow(h)!; return { left: `${f.left}/${f.picked}`, top: short(f.top), critical: short(f.critical), aside: short(f.aside) }; };
const again = (h: Hero, answers: Answers): void => { apply(h, Object.values(answers), { note: NOTES.assess, title: '', scene: false }); };

describe('выбор модели закреплён', () => {
  it('новые находки список не меняют, а попадают в «Попутно»', () => {
    const h = picked({ ...said(A, 'almost', [at(1), at(20)]), ...said(B, 'almost', [at(40)]) }, 1, 40);
    expect(see(h)).toEqual({ left: '2/2', top: [`${A}:1`, `${B}:всё`], critical: [], aside: [`${A}:20 →`] });
    again(h, { ...said(A, 'almost', [at(60), at(1), at(20)]), ...said(C, 'almost', [at(80)]) });
    expect(see(h)).toEqual({ left: '2/2', top: [`${A}:1`, `${B}:всё`], critical: [], aside: [`${A}:60,20 →`, `${C}:всё`] });
  });
  it('исправленное, принятое и ставшее мелочью уходит, и место не занимает никто; вернули находку — вернулось', () => {
    const h = picked({ ...said(A, 'almost', [at(1), at(20)]), ...said(B, 'almost', [at(40), at(60)]), ...said(C, 'almost', [at(80), at(100)]) }, 1, 40, 80);
    again(h, said(A, 'almost', [at(20)]));
    again(h, said(C, 'almost', [at(80, 'rare', 'cosmetic'), at(100)]));
    acceptFlaw(h, B, at(40), 'meant', 'Так задумано');
    expect(see(h)).toMatchObject({ left: '0/3', top: [], aside: [`${A}:всё`, `${B}:всё`, `${C}:всё`] });
    returnFlaw(h, B, h.accepted![0]!.at);
    expect(see(h)).toMatchObject({ left: '1/3', top: [`${B}:40`] });
  });
  it('сдвиг строк и спрятанный секрет место не теряют, а чужой секрет в том же файле за него не сходит', () => {
    const h = picked({ ...said(A, 'almost', [at(1), at(20)]), ...said(B, 'almost', [at(40, 'work', 'trouble', { quote: '[ключ скрыт]' }), at(60)]) }, 1, 40);
    again(h, { ...said(A, 'almost', [{ ...at(1), line: 9 }, at(20)]), ...said(B, 'almost', [at(47, 'work', 'trouble', { quote: '[ключ скрыт]' }), at(60)]) });
    expect(see(h)).toMatchObject({ left: '2/2', top: [`${A}:9`, `${B}:47`] });
    expect(h.focus!.picks.map((p) => p.flaw?.line)).toEqual([9, 47]);
    again(h, said(A, 'almost', [at(30, 'work', 'trouble', { quote: '[ключ скрыт]' }), at(20)]));
    expect(see(h)).toMatchObject({ left: '1/2', top: [`${B}:47`] });
  });
  it('«неизвестно» не закрывает место, строка ведёт на проверку', () => {
    const h = picked(said(A, 'almost', [at(1)]), 1);
    again(h, said(A, 'unknown'));
    expect(see(h)).toMatchObject({ left: '1/1', top: [`${A}:всё blank →`] });
  });
  it('проверка другой ступени прячется вместе с местом и возвращается с ней', () => {
    const of = (from: string): string => KIT.checks.find((c) => c.hunt && c.from === from && !c.wound && !c.soft && !c.chats && !c.release && c.by === 'model')!.id;
    const [own, wide] = [of('me'), of('all')];
    const h = picked({ ...said(own, 'almost', [at(1)]), ...said(wide, 'almost', [at(40)]) }, 1, 40);
    const both = see(h);
    h.stage = 'me';
    expect(see(h)).toMatchObject({ left: '1/1', top: [`${own}:всё`] });
    h.stage = 'all';
    expect(see(h)).toEqual(both);
  });
});

describe('критичное не спрятать', () => {
  it('невыбранное критичное — отдельным разделом, пятёрку не вытесняет; новое и неподтверждённое помечены', () => {
    const h = picked({ ...said(A, 'almost', [at(1)]), ...said(B, 'no', [loss(40), at(60)]) }, 1);
    expect(see(h)).toEqual({ left: '1/1', top: [`${A}:всё`], critical: [`${B}:40`], aside: [`${B}:60 →`] });
    again(h, said(C, 'no', [loss(80, false)]));
    expect(see(h)).toMatchObject({ left: '1/1', top: [`${A}:всё`], critical: [`${B}:40`, `${C}:всё fresh unsure`] });
  });
  it('критичное той же проверки входит в её строку: второго задания на проверку нет', () => {
    const h = picked(said(A, 'no', [at(1), loss(20), at(40)]), 1);
    expect(see(h)).toEqual({ left: '1/1', top: [`${A}:1,20`], critical: [], aside: [`${A}:40 →`] });
  });
  it('ранение без мест тоже видно', () => {
    const h = picked({ ...said(A, 'almost', [at(1)]), ...said('Н12', 'no') }, 1);
    expect(see(h).critical).toEqual(['Н12:всё']);
  });
});

describe('список по правилам, пока выбора не было', () => {
  it('сначала критичное, не больше пяти мест и двух важных с одной проверки', () => {
    const h = hero({ ...said(A, 'almost', [1, 20, 40, 60].map((n) => at(n))), ...said(B, 'no', [loss(80)]), ...said(C, 'almost', [at(100), at(120), at(140)]) });
    expect(see(h)).toEqual({ left: '5/5', top: [`${B}:всё`, `${A}:1,20`, `${C}:100,120`], critical: [], aside: [`${A}:40,60 →`, `${C}:140 →`] });
    expect(focusNow(h)).toMatchObject({ by: 'rules', of: 8 });
    expect(focusNow(hero({}))).toBeNull();
  });
  it('одно место, названное двумя проверками, показываем один раз', () => {
    const h = hero({ ...said(A, 'almost', [at(1)]), ...said(B, 'almost', [at(1), at(40)]) });
    expect(focusNow(h)!.of).toBe(2);
  });
  it('похожая строка в другом месте файла за отобранную не сходит: ни общая скобка, ни точно такая же', () => {
    const block = (line: number, body: string): Flaw => at(line, 'work', 'trouble', { quote: `${body} {\n}`, near: { rows: [`${body} {`, '}'], up: `up${line}`, down: `down${line}` } });
    const h = picked(said(A, 'almost', [block(10, 'try'), block(200, 'for')]), 10);
    again(h, said(A, 'almost', [block(200, 'for')]));
    expect(see(h)).toMatchObject({ left: '0/1', top: [], aside: [`${A}:всё`] });
    const twin = (line: number): Flaw => at(line, 'work', 'trouble', { quote: 'await save();', near: { rows: ['await save();'], up: `up${line}`, down: `down${line}`, twin: true } });
    const w = picked(said(B, 'almost', [twin(10), twin(200)]), 10);
    expect(focusNow(w)!.top[0]!.plan.gains).toEqual([]);
    acceptFlaw(w, B, twin(10), 'meant', 'Так задумано');
    expect(see(w)).toMatchObject({ left: '0/1', top: [] });
  });
  it('цитату того же места взяли длиннее, а файл сдвинулся — место то же', () => {
    const line = at(4, 'work', 'trouble', { quote: 'await write(x);', near: { rows: ['await write(x);'], up: 'const x = 1;', down: 'done();' } });
    const h = picked(said(A, 'almost', [line]), 4);
    again(h, said(A, 'almost', [{ ...line, line: 11, quote: 'const x = 1;\nawait write(x);\ndone();', near: { rows: ['const x = 1;', 'await write(x);', 'done();'], up: 'start();', down: 'end();' } }]));
    expect(see(h)).toMatchObject({ left: '1/1', top: [`${A}:всё`] });
    // Та же строка между другими соседями — другое место.
    const w = picked(said(A, 'almost', [line]), 4);
    again(w, said(A, 'almost', [{ ...line, line: 90, quote: 'open();\nawait write(x);\nclose();', near: { rows: ['open();', 'await write(x);', 'close();'], up: 'start();', down: 'end();' } }]));
    expect(see(w)).toMatchObject({ left: '0/1', top: [] });
  });
  it('приняли одно из двух одинаковых мест рядом — взятое задание ждёт второго', () => {
    const twin = (line: number): Flaw => at(line, 'work', 'trouble', { quote: 'await a.close();', near: { rows: ['await a.close();'], up: `up${line}`, down: `down${line}`, twin: true } });
    const h = hero(said(A, 'almost', [twin(2), twin(4)]), { tasks: [{ id: 'q-1', plan: { key: A, checks: [A], title: 'Исправить', why: '', wound: false, gains: [] }, text: 'Текст', state: 'sent', openedAt: AT, base: {}, places: { [A]: [twin(2), twin(4)] } }] });
    acceptFlaw(h, A, twin(2), 'meant', 'Так задумано');
    expect(h.tasks[0]!.state).toBe('sent');
    acceptFlaw(h, A, twin(4), 'meant', 'Так задумано');
    expect(h.tasks[0]!.state).toBe('done');
  });
  it('критичное не прячем за неважным двойником из другой проверки', () => {
    const h = picked(said(A, 'almost', [at(1)]), 1);
    again(h, said(B, 'no', [loss(1)]));
    expect(see(h)).toMatchObject({ top: [`${A}:всё`], critical: [`${B}:всё fresh`] });
  });
  it('модель выбрала связку: исправили одну проверку — вторая остаётся в списке, а не становится новой', () => {
    const h = hero({ ...said('Б2', 'no'), ...said('Т1', 'no') });
    h.focus = chosen(choices(kitFor(h), h, false), [1], AT);
    again(h, said('Б2', 'yes'));
    expect(see(h)).toEqual({ left: '1/1', top: ['Т1:всё'], critical: [], aside: [] });
    again(h, said('Т1', 'yes'));
    expect(see(h)).toMatchObject({ left: '0/1', top: [] });
  });
  it('связка обновлений — одно место; пробитая атака — место, пока не закрыта', () => {
    const h = hero({ ...said('Б2', 'no'), ...said('Т1', 'no'), ...said('К6', 'almost') });
    const keys = (attack: boolean): string[] => choices(kitFor(h), h, attack).map((c) => c.plan.key);
    expect(keys(true)).toEqual(['Б2+Т1', 'К6']);
    expect(keys(false)).toEqual(['Б2+Т1']);
    h.focus = { at: AT, of: 1, picks: [{ check: 'Т1', flaw: null }] };
    expect(see(h)).toMatchObject({ left: '1/1', top: ['Б2+Т1:всё'] });
    again(h, said('Б2', 'yes'));
    expect(see(h)).toMatchObject({ left: '1/1', top: ['Т1:всё'] });
  });
});

describe('ответ модели и файл героя', () => {
  it('чужие, повторные и лишние номера отбрасываем', () => {
    const h = hero(said(A, 'almost', [1, 20, 40, 60, 80, 100, 120].map((n) => at(n))));
    const list = choices(kitFor(h), h, false);
    expect(chosen(list, [2, 2, 0, -1, 99, 1.5, 1, 3, 4, 5, 6], AT).picks.map((p) => p.flaw?.line)).toEqual([20, 1, 40, 60, 80]);
    expect(TOP).toBe(5);
  });
  it('испорченный выбор отпадает один, герой остаётся', async () => {
    const dir = await tmp();
    await mkdir(join(dir, 'heroes'));
    const read = async (focus: unknown): Promise<Focus | undefined> => {
      await writeFile(join(dir, 'heroes', 'hero-one.json'), JSON.stringify({ ...hero({}), focus }));
      const [h] = await new Store(dir).heroes();
      expect(h!.id).toBe('hero-one');
      return h!.focus;
    };
    const good: Focus = { at: AT, of: 3, tags: { s: 'v1' }, picks: [{ check: A, flaw: at(1) }, { check: 'К6', flaw: null }], passed: [{ check: B, flaw: loss(2) }] };
    expect(await read(good)).toEqual(good);
    expect(await read('да')).toBeUndefined();
    expect(await read({ ...good, picks: [{ check: A, flaw: { what: 1 } }, 'x', { check: 'К6', flaw: null }], passed: 5 })).toEqual({ at: AT, of: 3, tags: { s: 'v1' }, picks: [{ check: 'К6', flaw: null }] });
  });
});

describe('задание только на отобранные места', () => {
  const quest = (h: Hero, id: string, state: Quest['state']): Quest => { const r = rowOf(focusNow(h), id)!; return { id: `q-${id}`, plan: r.plan, text: 'Текст', state, openedAt: AT, base: {}, places: structuredClone(r.places ?? { [id]: h.answers[id]!.probe!.flaws }) }; };
  it('в тексте только они, прирост обещан, только если вошли все', () => {
    const h = picked({ ...said(A, 'almost', [at(1), at(20)]), ...said(B, 'almost', [at(40)]) }, 1, 40);
    const [a, b] = [A, B].map((id) => openTasks(h).find((t) => t.plan.key === id)!) as [ReturnType<typeof openTasks>[number], ReturnType<typeof openTasks>[number]];
    expect(a.text).toContain('Место 1');
    expect(a.text).not.toContain('Место 20');
    expect(a.text).toContain('Других мест у этой проверки: 1. Исправлять их сейчас не нужно.');
    expect(b.text).not.toContain('Других мест');
    expect(a.plan).toMatchObject({ gains: [], story: 'Случай 1' });
    expect(b.plan.gains.length).toBeGreaterThan(0);
  });
  it('приняли отобранное место — задание закрылось, хотя проверка ещё «почти»; вернули — снова в работе', () => {
    const h = picked(said(A, 'almost', [at(1), at(20)]), 1);
    h.tasks = [quest(h, A, 'sent')];
    acceptFlaw(h, A, at(20), 'meant', 'Чужое место');
    expect(h.tasks[0]!.state).toBe('sent');
    returnFlaw(h, A, h.accepted![0]!.at);
    acceptFlaw(h, A, at(1), 'meant', 'Так задумано');
    expect(h.answers[A]!.verdict).toBe('almost');
    expect(h.tasks[0]).toMatchObject({ state: 'done', byUser: true });
    returnFlaw(h, A, h.accepted![0]!.at);
    expect(h.tasks[0]!.state).toBe('sent');
  });
  it('отобранное стало мелочью — задание закрылось, чужое место не держит', () => {
    const h = picked(said(A, 'almost', [at(1), at(20)]), 1);
    h.tasks = [quest(h, A, 'sent')];
    again(h, said(A, 'almost', [at(1, 'rare', 'cosmetic'), at(20)]));
    expect(h.tasks[0]!.state).toBe('done');
  });
  it('возражение на чужое место сдаче не мешает, на своё — мешает', () => {
    const h = picked(said(A, 'almost', [at(1), at(20)]), 1);
    const q = quest(h, A, 'sent');
    const object = (flaw: Flaw | null): void => { h.objections = [{ check: A, version: KIT.get(A)!.version, flaw, kind: 'meant', why: 'Так', at: AT, agent: 'Codex' }]; };
    object(at(20));
    expect(closedTo(h, q)).toBeNull();
    for (const f of [at(1), null]) { object(f); expect(closedTo(h, q)).toContain('Сначала человек ответит'); }
  });
  it('старый ответ без выбора живёт как раньше', () => {
    const h = hero({});
    put(h, Object.values(said(A, 'almost', [at(1)])) as Answer[]);
    expect(h).not.toHaveProperty('focus');
  });
});
