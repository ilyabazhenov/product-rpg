import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { en } from '../src/app/words/en.ts';
import { ru } from '../src/app/words/ru.ts';
import type { HeroView, TrialProgress } from '../src/contract/state.ts';
import { FormError } from '../src/core/form.ts';
import type { Answer } from '../src/core/types.ts';
import { DANGERS } from '../src/facts/danger.ts';
import type { Lang } from '../src/lang/index.ts';
import type { Ask } from '../src/runners/types.ts';

const RUSSIAN = /[а-яё«»№]/i;
/** Номера проверок — «И8», «Б4» — и пометки истории не переводим: их читает программа. */
const CODES = /[А-ЯЁ]\d+/g;

/** Язык держится на константах модулей, поэтому каждый раз загружаем их заново. */
async function speak<T>(lang: Lang, run: () => Promise<T>): Promise<T> {
  vi.resetModules();
  (await import('../src/lang/index.ts')).setLang(lang);
  try { return await run(); } finally { vi.resetModules(); }
}

describe('словарь сценариев', () => {
  const shape = (v: unknown): unknown => (typeof v === 'function' ? v.length : Array.isArray(v) ? v.map(shape) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v);
  it('ключи и число аргументов на двух языках одинаковые', () => expect(shape(en)).toEqual(shape(ru)));
  it('в английском нет русских букв и кавычек', () => expect(readFileSync('src/app/words/en.ts', 'utf8').split('\n').filter((l) => RUSSIAN.test(l))).toEqual([]));
  it('виды опасных мест названы в том же порядке, что в расчёте', () => {
    expect(ru.refute.dangers).toEqual(DANGERS);
    expect(en.refute.dangers).toHaveLength(DANGERS.length);
  });
  it('даты и числа по-английски', () => {
    expect([ru, en].map((w) => w.download.old('X', '2026-12-05'))).toEqual(['X. Изучаю версию, скачанную 05.12.2026', 'X. Studying the version downloaded on December 5, 2026']);
    expect([ru, en].map((w) => w.tasks.loading('a/b#fix'))).toEqual(['Загружаю a/b, ветка fix', 'Loading a/b, branch fix']);
    expect([en.submit.runs(1), en.submit.runs(5)].map((x) => x.split(',')[0])).toEqual(['Agents have already submitted this task 1 time', 'Agents have already submitted this task 5 times']);
  });
});

it('ответ не по форме: модели об этом говорим по-русски, человеку — на его языке', async () => {
  const say = (lang: Lang): Promise<string[]> => speak(lang, async () => {
    const { FormError: Form, readPicks, readAttacks } = await import('../src/core/form.ts');
    const { message } = await import('../src/app/context.ts');
    const of = (f: () => unknown): string => { try { f(); return 'вышло'; } catch (e) { expect(e).toBeInstanceOf(Form); return message(e); } };
    return [of(() => readPicks({}, 'r', 1)), of(() => readAttacks({ run: 'x', attacks: [] }, 'r')), of(() => readPicks({ run: 'r', picks: [9] }, 'r', 1)), message(new Error('Своё')), message(new Form('Незнакомое'))];
  });
  expect(await say('ru')).toEqual([ru.form.shape, ru.form.run, ru.form.picks, 'Своё', 'Незнакомое']);
  expect(await say('en')).toEqual([en.form.shape, en.form.run, en.form.picks, 'Своё', 'Незнакомое']);
  expect(new FormError('Ответ не по форме').message).toBe(ru.form.shape);
});

it('итог испытания: те же ответы, слова на своём языке', async () => {
  const attack = (id: string, outcome: TrialProgress['attacks'][number]['outcome']): TrialProgress['attacks'][number] => ({ id, title: 'Sum subtracts', file: 'src/sum.ts', outcome, by: null }) as unknown as TrialProgress['attacks'][number];
  const run = (lang: Lang): Promise<Answer[]> => speak(lang, async () => {
    const { battleAnswer, cleanAnswer } = await import('../src/app/fight.ts');
    const clean = { total: 12, broken: [] as string[], flaky: [] as string[], ms: 95_000 };
    type Clean = Parameters<typeof cleanAnswer>[1];
    return [
      cleanAnswer('npm test', { ...clean, broken: ['a', 'b', 'c', 'd'], flaky: ['e'] } as Clean, null, []),
      battleAnswer([...Array.from({ length: 11 }, (_, i) => attack(`b${i}`, 'blocked')), attack('m', 'missed')]),
      battleAnswer(Array.from({ length: 4 }, (_, i) => attack(`m${i}`, 'missed'))),
    ];
  });
  const [a, b] = [await run('ru'), await run('en')];
  expect(b.map((x) => [x.id, x.verdict])).toEqual(a.map((x) => [x.id, x.verdict]));
  expect(a[0]!.why).toBe('Всегда падают тесты: a, b, c и ещё 1. Падают через раз: e');
  expect(b[0]!.why).toBe('These tests always fail: a, b, c and 1 more. These tests fail now and then: e');
  expect([a[0]!.evidence[0]!.output, b[0]!.evidence[0]!.output].map((x) => x!.split('; ').at(-1))).toEqual(['один прогон 1,6 мин', 'one run: 1.6 min']);
  expect(b[1]!.why).toBe('The tests caught 11 of 12 errors');
  expect(JSON.stringify(b).replace(CODES, '')).not.toMatch(RUSSIAN);
});

/** Что получилось у одного языка. */
interface Told { views: HeroView[]; prompts: string[]; errors: string[] }

/** Один и тот же сценарий: оценка, взятое задание, проверка, отказ засчитать, выбор главного. Модель и там и там отвечает одинаково, по-английски: русское в итоге могло прийти только из программы. */
async function story(): Promise<Told> {
  const w = await import('./appWorld.ts');
  const { commit, put, repo, dropTmp } = await import('./helpers.ts');
  const { RunnerError } = await import('../src/runners/types.ts');
  const HOLE = 'await rm(input);';
  const FLAW = { what: 'Nothing guards the record', harm: 'опасно', file: 'src/sum.ts', line: 2, quote: 'export const quiet', story: 'You closed the program and lost the record.' };
  const because = (r: Record<string, unknown>, why: string): Record<string, unknown> => ({ ...r, why });
  let mended = false;
  let limited = false;
  const f = w.fake((id) => (id === 'И3' || id === 'Р1' ? because(w.no(id), `No ${id}`) : because(w.yes(id), `Has ${id}`)), {
    hunt: (id) => ({ why: 'Looked through', places: [{ file: 'src/sum.ts', what: 'adding' }], ...(id === 'И2' ? { outcome: 'нашёл', flaws: [{ ...FLAW, what: 'No word about the wait', harm: 'неопасно', line: 1, quote: 'export const sum' }] } : id === 'И8' ? (mended ? { fixed: [{ n: 1, file: 'src/sum.ts', line: 1, quote: 'export const sum' }] } : { outcome: 'нашёл', flaws: [FLAW] }) : {}) }),
    recheck: (_, n) => ({ ...w.still(n), why: 'The record is lost', story: FLAW.story }), confirm: (_, n) => ({ ...w.still(n), verdict: 'нарушение', why: 'It is lost', story: FLAW.story }),
    fail: (ids) => { if (limited && ids[0]!.startsWith('А')) throw new RunnerError('limit', 'Limit', '18:00'); },
  });
  const asked: Ask[] = [];
  const base = f.ask.bind(f);
  // Поиск исключений в «Надёжности» каждый раз отвечает не по форме.
  f.ask = async (a) => { asked.push(a); const r = await base(a); return a.prompt.includes('Попробуй опровергнуть') && /^### Р\d+\. /m.test(a.prompt) ? { ...r, json: {} } : { ...r, json: JSON.parse(JSON.stringify(r.json).replaceAll('Коротко о главном', 'In short')) as unknown }; };
  const dates = { GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T10:00:00Z' };
  Object.assign(process.env, dates);
  try {
    const d = repo({ ...w.APP, 'package.json': w.APP['package.json'].replace('Демо', 'Demo'), 'CLAUDE.md': '# Rules\n\nRun tests: `npm test`.\n', 'src/sum.test.ts': '// tests\n', 'src/p1.ts': `${HOLE}\n`, 'src/p2.ts': `${HOLE}\n` });
    const e = await w.engine(f);
    const id = await e.api.addHero(w.draft(d, { name: 'Demo' }));
    const views: HeroView[] = [];
    const see = async (): Promise<void> => { await e.idle(); views.push(structuredClone(await e.view(id))); };
    const errors: string[] = [];
    const refused = (p: Promise<unknown>): Promise<unknown> => p.then(() => errors.push('вышло'), (x: Error) => errors.push(x.message));

    await refused(e.api.assess(id, ['ui'], w.BY, false));
    await e.api.assess(id, ['ui', 'sec', 'rel', 'stk'], w.BY, true);
    await see();
    limited = true;
    await e.api.assess(id, ['arc'], w.BY, true);
    await see();
    limited = false;
    await e.api.resume(id, null);
    await see();
    await e.api.pickFocus(id);
    await see();
    // «И8» исправили, а «И3» нет: одно засчитано, другое нет.
    await e.show(id, 'И8');
    await e.start(id);
    mended = true;
    commit(d, { 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const quiet = (a: number): number => a * 3;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await see();
    await refused(e.start(id));
    await e.show(id, 'И3');
    await refused(e.check(id, null, null, false));
    await e.start(id);
    put(d, { 'src/extra.ts': 'export const undo = 1;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await see();
    await e.api.dispute(id, 'И3', 'yes', 'Meant');
    await see();

    for (const p of [
      () => e.api.dispute(id, 'И3', 'yes', ''), () => e.api.dispute(id, 'Б1', 'maybe' as never, 'x'), () => e.api.showLesson(id, 'none'), () => e.api.showAttack(id, 'none'), () => e.api.dropQuest(id, 'none'), () => e.api.resume(id, null),
      () => e.api.inspectFolder(join(d, 'none')), () => e.api.inspectFolder('/'), () => e.api.inspectRepo('ftp://x'), () => e.api.addHero(w.draft(d, { name: 'Twin' })), () => e.api.addHero(w.draft(d, { name: ' ' })), () => e.api.removeSource(id, 'x'),
      () => e.api.setBranch(id, 'x', 'main'), () => e.api.assess(id, [], w.BY, true), () => e.api.trial(id, 99, { command: 'npm test', install: null }, w.BY, true), () => e.api.trial(id, 1, { command: '', install: null }, w.BY, true), () => e.api.disputeAttack(id, 'none'),
      () => e.api.preview(id, 'src/none.ts', 1), () => e.api.setApiKey('api-none', 'k'), () => e.api.addApi({ name: '', url: 'http://localhost:1', key: '', model: '' }), () => e.api.assess('none', ['ui'], w.BY, true), () => e.api.decideObjection(id, 'И8', 'x', true),
      () => e.api.acceptFlaw(id, 'И8', { what: 'x', harm: false, file: 'a', line: 1, quote: 'q' }, 'meant', 'x'), () => e.api.restoreHero('hero-none'),
    ]) await refused(p());
    await e.api.removeHero(id);
    await w.closeAll();

    /** Номер оценки и папка каждый раз новые, а файлы сведений пишутся сразу, и порядок у них любой. */
    const plain = (s: string): string => {
      const lines = s.replace(/(Номер оценки: )[\w-]+/g, '$1N').replaceAll(basename(d), 'DIR').split('\n').filter((l) => !l.startsWith('Язык ответа:'));
      const own = (l: string): boolean => l.startsWith('> productrpg-facts/');
      return [...lines.filter((l) => !own(l)), ...lines.filter(own).sort()].join('\n');
    };
    return { views, errors: errors.map((x) => x.replaceAll(basename(d), 'DIR')), prompts: asked.map((a) => `${a.kind}\n${plain(a.system)}\n---\n${plain(a.prompt)}`).sort() };
  } finally { for (const k of Object.keys(dates)) delete process.env[k]; await w.closeAll(); dropTmp(); }
}

/** Всё, кроме слов: по этому программа решает. */
const bones = (h: HeroView): unknown => ({
  answers: Object.fromEntries(Object.entries(h.answers).map(([id, a]) => [id, [a.verdict, a.judge.by, a.evidence.map((e) => [e.kind, e.file, e.line, e.quote, e.status]), a.probe && [a.probe.outcome, a.probe.places.length, a.probe.flaws.map((f) => [f.file, f.line, f.harm, f.grade?.way, f.grade?.cost]), a.probe.map && [a.probe.map.total, a.probe.map.left, a.probe.map.missed.length]]]])),
  level: h.level, grade: h.grade, ready: h.ready, growth: h.growth.sum, left: h.left?.stats, owner: h.owner, waiting: h.waiting, ceiling: h.ceiling,
  quests: h.quests.map((q) => [q.key, q.checks, q.wound, q.gains.length]), focus: h.focus && [h.focus.by, h.focus.picked, h.focus.left], choice: h.choice?.of, unranked: h.unranked?.flaws,
  tasks: h.tasks.map((q) => [q.plan.key, q.state, q.fault, q.byUser, q.stopped]), path: h.path.map((s) => [s.note, s.from, s.to, s.items.map((x) => [x.check, x.from, x.to])]), scenes: h.scenes.map((s) => [s.stat, s.from, s.to, s.healed]),
});
/** Пометки истории окно переводит само, а язык ответа программа пишет в `lang`. */
const NOTES = ['Начало', 'Оценка', 'Перепроверка', 'Задание', 'Ваш ответ'];

describe('один сценарий на двух языках', () => {
  let a: Told;
  let b: Told;
  beforeAll(async () => { a = await speak('ru', story); b = await speak('en', story); }, 60_000);
  afterAll(() => vi.resetModules());

  it('ответы, уровни, задания и их порядок те же', () => {
    expect(b.views.map(bones)).toEqual(a.views.map(bones));
    expect(a.views.slice(4).map((h) => h.tasks.map((q) => `${q.plan.key} ${q.state}`).join())).toEqual(['И8 done', 'И3 failed', 'И3 done']);
    expect(a.views[4]!.answers['И8']!.verdict).toBe('yes');
    expect(a.views[0]!.answers['И8']!.verdict).toBe('no');
    expect(a.views[0]!.answers['Б4']!.verdict).toBe('unknown');
    expect(a.views[1]!.left?.stats).toEqual(['arc']);
  });
  it('запросы к модели дословно те же, кроме строки о языке ответа', () => {
    expect(b.prompts).toEqual(a.prompts);
    for (const kind of ['hunt', 'danger', 'pick']) expect(a.prompts.some((p) => p.startsWith(kind))).toBe(true);
  });
  it('в английском окне нет русских слов', () => {
    const left: string[] = [];
    const walk = (v: unknown, at: string): void => {
      if (typeof v === 'string') { if (RUSSIAN.test(v.replace(CODES, '')) && !NOTES.includes(v)) left.push(`${at}: ${v}`); } else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) if (k !== 'gaps') walk(x, `${at}.${k}`);
    };
    // `gaps` — коды мест: их сравнивает программа, на экране их нет.
    for (const v of b.views) walk(v, '');
    expect([...new Set(left)]).toEqual([]);
  });
  it('отказы понятны на обоих языках', () => {
    expect(a.errors.filter((x) => !RUSSIAN.test(x))).toEqual([]);
    expect(b.errors.filter((x) => RUSSIAN.test(x))).toEqual([]);
    expect(b.errors).toHaveLength(a.errors.length);
    expect([a.errors[0], b.errors[0]]).toEqual(['Нужно ваше согласие: код «Demo» прочитает claude. Дать его можно в новой оценке', 'Your consent is needed: the code of “Demo” will be read by claude. You can give it in a new assessment']);
  });
  it('места, которые модель пропустила, названы на языке человека', () => {
    const missed = (t: Told): string[] => t.views[0]!.answers['Б4']!.probe!.map!.missed;
    const gaps = (t: Told): string[] | undefined => t.views[0]!.answers['Б4']!.gaps;
    expect(gaps(b)).toEqual(gaps(a));
    expect(gaps(a)).toEqual(missed(a));
    expect([missed(a), missed(b)]).toEqual([['src/p1.ts: удаление файла', 'src/p2.ts: удаление файла'], ['src/p1.ts: deleting a file', 'src/p2.ts: deleting a file']]);
  });
});
