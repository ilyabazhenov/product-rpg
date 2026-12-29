import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isOwnPage, resolvePath } from '../src/main/scheme.ts';
import { agentsNote, CLIENTS, configFor, lastText } from '../src/ui/agents.ts';
import { aboutNote, barEnds, commandParts, dataNote, day, duration, fullModel, homeless, huntLines, levelText, partOf, plural, runnersNote, stepText, stepTip, tilde, usual, usualText } from '../src/ui/format.ts';
import { knight } from '../src/ui/figure/knight.ts';
import { levelsOf, lookOf, unsureOf, withLevels } from '../src/ui/parts/Figure.tsx';
import { outfit } from '../src/ui/figure/outfits.ts';
import { HUE } from '../src/ui/figure/paint.ts';
import { land, LAND_HUE } from '../src/ui/figure/scenes.ts';
import type { AppState, GithubView, HeroView, Job, RunnerView, RunRecord, StatProgress, TaskView, UpdateView, Work } from '../src/contract/state.ts';
import type { QuestPlan } from '../src/core/quest.ts';
import type { Cause, Change, ChangeItem } from '../src/core/cause.ts';
import { kitFor, kitOf } from '../src/core/checks.ts';
import { gate, heroLevel, readiness, statLevel } from '../src/core/levels.ts';
import type { PathItem, Step } from '../src/core/path.ts';
import { graded } from '../src/core/rank.ts';
import { BEASTS, HUES, STATS, type Cost, type Flaw, type Way, type Answer, type Answers, type HeroType, type Stage, type Stat, type Verdict } from '../src/core/types.ts';
import { doubtOf, gateLine, gateText } from '../src/ui/gate.ts';
import { ship } from '../src/core/ship.ts';
import type { FocusRow } from '../src/core/focus.ts';
import { batchDone, batchText, byUrgency, checkable, criticalOf, askedOf, finished, hasNext, isStale, isTold, linesOf, reasonOf, RUNNING, rowsOf, shelfOf, weakFirst, workText } from '../src/ui/lines.ts';
import type { Place } from '../src/ui/app.ts';
import { back, enter, nameOf, tabOf, valid, visit } from '../src/ui/places.ts';
import { above, dotsOf, dotText, draw, growthText, lone, nowLabel } from '../src/ui/path.ts';
import { aligned, byRank, flawsOf, foundText, harmText, proofOf, rankTag, rankWhy, restOf, restOfProofs, uncommittedText } from '../src/ui/proofs.ts';
import { whyLine, whyTitle, whyUnder } from '../src/ui/why.ts';
import { T } from '../src/ui/texts.ts';
import { contrast, hex, oklch } from './color.ts';

const KIT = kitOf('app');

it('поиск исключений: с картой места считает программа, без неё их назвала модель', () => {
  const p = { outcome: 'clean' as const, was: 'yes' as const, places: ['a', 'b'], flaws: [] };
  const map = (total: number, left: number) => ({ map: { total, left, missed: [] } });
  expect(huntLines(p)).toEqual(['Искали исключения: не нашли, модель назвала 2 места']);
  // Опасных мест в коде нет: говорим то же, что и без списка.
  expect(huntLines({ ...p, ...map(0, 0) })).toEqual(['Искали исключения: не нашли, модель назвала 2 места']);
  expect(huntLines({ ...p, ...map(24, 0) })).toEqual(['Искали исключения: не нашли', 'Программа нашла 24 места, где чужие данные могут навредить. Модель ответила обо всех']);
  expect(huntLines({ ...p, ...map(1, 0) })[1]).toBe('Программа нашла 1 место, где чужие данные могут навредить. Модель ответила о нём');
  expect(huntLines({ ...p, outcome: 'found', ...map(30, 21) })).toEqual(['Программа нашла 30 мест, где чужие данные могут навредить. Модель не ответила о 21 месте']);
  expect(huntLines({ ...p, outcome: 'skipped', note: 'Обрыв связи', ...map(2, 2) })).toEqual(['Исключения не искали: Обрыв связи', 'Программа нашла 2 места, где чужие данные могут навредить. Модель не ответила о 2 местах']);
  expect(huntLines({ ...p, outcome: 'skipped', note: 'модель не успела просмотреть всё', ...map(80, 0) })[0]).toBe('Поиск исключений не закончен: модель не успела просмотреть всё');
  expect(huntLines({ ...p, outcome: 'found' })).toEqual([]);
  // Опасное: что подтвердила отдельная перепроверка, что нет и до чего она не дошла.
  const at = (harm: boolean, recheck?: boolean) => ({ what: 'Место', harm, file: 'a.ts', line: 1, quote: 'x', ...(recheck === undefined ? {} : { recheck: { harm: recheck, why: 'Есть копия' } }) });
  expect(huntLines({ ...p, outcome: 'found', flaws: [at(true, true), at(false, false), at(false, false), at(true), at(false)] })).toEqual(['Опасные места: подтвердилось 1, не подтвердилось 2, не перепроверено 1']);
  expect(huntLines({ ...p, outcome: 'found', flaws: [at(false)] })).toEqual([]);
  expect([at(true, true), at(false, false), at(true), at(false)].map(harmText)).toEqual(['Опасно: Есть копия', 'Не опасно: Есть копия', 'Опасно, отдельно не перепроверено', null]);
});

describe('важность находок на экране', () => {
  const flaw = (what: string, way?: Way, cost?: Cost, more: Partial<Flaw> = {}): Flaw => graded({ what, harm: false, file: 'a.ts', line: 1, quote: 'x', ...(way && cost ? { grade: { way, cost, story: `Сценарий: ${what}.`, v: 1 as const } } : {}), ...more });
  const [lost, rare, slow, old] = [flaw('Очередь', 'work', 'loss'), flaw('Копия', 'rare', 'loss'), flaw('Ожидание', 'fault', 'trouble'), flaw('Старая')] as const;
  it('метка, сценарий и оба ответа; важность не узнали — так и сказано', () => {
    expect([lost, rare, slow, old].map(rankTag)).toEqual([{ word: 'критично', bad: true }, { word: 'важно', bad: false }, { word: 'важно', bad: false }, { word: 'важность не определена', bad: false }]);
    expect(rankWhy(lost)).toEqual(['Сценарий: Очередь.', 'Обычная работа, потеря без возврата. Отдельно не перепроверено.']);
    expect(rankWhy({ ...lost, recheck: { harm: true, why: 'Копии нет.' } })[1]).toBe('Обычная работа, потеря без возврата. Копии нет.');
    expect(rankWhy(rare)[1]).toBe('Редкое стечение, потеря без возврата.');
    expect(rankWhy(old)).toEqual([]);
    // Слова таблицы и метка расходятся — объясняем почему.
    expect(rankWhy(flaw('Место', 'work', 'cosmetic', { floor: 'important' }))[1]).toBe('Обычная работа, косметика. Понижение ещё не подтверждено.');
    expect(rankWhy(flaw('Место', 'work', 'cosmetic', { loss: true }))[1]).toBe('Обычная работа, косметика. Раньше это место называли потерей.');
  });
  it('счёт по важности, критичные первыми; у старых ответов слова прежние', () => {
    const small = flaw('Мелочь', 'work', 'cosmetic');
    expect(foundText({ flaws: [slow, old, lost], minor: [small, small] })).toBe('Нашлось критичное: 1, важное: 1, без оценки важности: 1, мелочи: 2');
    expect([foundText({ flaws: [old] }), foundText({ flaws: [old, old] })]).toEqual(['Нашлось исключение', 'Нашлись исключения: 2']);
    expect(byRank([slow, old, lost, rare]).map((f) => f.what)).toEqual(['Очередь', 'Ожидание', 'Старая', 'Копия']);
  });
  it('нашлись одни мелочи — «не нашли» не говорим', () => {
    const p = { outcome: 'clean' as const, was: 'yes' as const, places: ['a'], flaws: [], minor: [flaw('Мелочь', 'work', 'cosmetic')] };
    expect(huntLines(p)).toEqual(['Искали исключения: нашли только мелочи, 1']);
    expect(huntLines({ ...p, outcome: 'found', flaws: [lost] })).toEqual([]);
  });
  it('раздел и причина задания', () => {
    expect([shelfOf({ shelf: 'important', wound: false }), shelfOf({ wound: true }), shelfOf({ wound: false })]).toEqual(['important', 'critical', 'rest']);
    expect([reasonOf({ story: 'Сценарий', why: 'Причина' }), reasonOf({ why: 'Причина' })]).toEqual(['Сценарий', 'Причина']);
  });
});

describe('адреса окна', () => {
  it('свои файлы открываются, наружу не выйти', () => {
    expect(resolvePath('/app/ui', 'app://productrpg/index.html')).toBe('/app/ui/index.html');
    expect(resolvePath('/app/ui', 'app://productrpg/assets/a.js')).toBe('/app/ui/assets/a.js');
    // Разбор адреса сам убирает «..»: путь остаётся внутри папки окна.
    expect(resolvePath('/app/ui', 'app://productrpg/%2e%2e/secret.js')).toBe('/app/ui/secret.js');
    for (const u of ['app://productrpg/..%2fsecret.js', 'app://other/index.html', 'file:///etc/passwd', 'app://productrpg/a.sh', 'app://productrpg/%00.js', 'app://productrpg//a.js']) expect([u, resolvePath('/app/ui', u)]).toEqual([u, null]);
  });
  it('запросы принимаем только от своей страницы', () => {
    expect(isOwnPage('app://productrpg/index.html')).toBe(true);
    for (const u of ['https://productrpg/index.html', 'app://productrpg.evil/index.html', 'app://productrpg/other.html', '']) expect(isOwnPage(u)).toBe(false);
  });
});

describe('доказательства', () => {
  const flaw = { what: 'Запись удаляется без вопроса.', harm: true, file: 'a.ts', line: 3, quote: 'remove(x)' };
  const said = { kind: 'quote' as const, file: 'b.ts', line: 1, quote: 'undo()', status: 'verified' as const };
  const answer: Answer = {
    id: 'И8', verdict: 'no', why: 'Нашлось исключение: Запись удаляется без вопроса.', at: '2026-12-20T10:00:00Z', checkVersion: 1, judge: { by: 'program' },
    evidence: [{ kind: 'quote', file: 'a.ts', line: 3, quote: 'remove(x)', status: 'verified', note: flaw.what }, said], probe: { outcome: 'found', was: 'yes', places: [], flaws: [flaw] },
  };
  it('без коммита: «сделано» только у ответа «да», у находки — где нашли', () => {
    const at = (verdict: Verdict) => uncommittedText({ ...answer, verdict, uncommitted: true });
    expect([at('yes'), at('almost'), at('no'), uncommittedText(answer)]).toEqual(['сделано, не закоммичено', 'нашли в незакоммиченном коде', 'нашли в незакоммиченном коде', null]);
  });
  it('рост обещаем одной строкой, ранение — если оно уйдёт', () => {
    expect([[true, false], [true, true], [false, true]].map(([level, healed]) => T.quest.gain(level!, healed!))).toEqual([', если засчитаем', ' и без ранения, если засчитаем', ' без ранения, если засчитаем']);
  });
  it('текст для агента сворачиваем, только если всё из него видно на экране', () => {
    const told = (more: object = {}, answers: Answers = { И8: answer }, checks = ['И8']) => isTold({ answers }, { plan: { checks } as unknown as QuestPlan, text: '', ...more });
    expect(told()).toBe(true);
    expect([told({ attackId: 'a' }), told({ lesson: { teacher: 'x', check: 'И8' } })]).toEqual([false, false]);
    // Мест нет или ответа нет совсем — читать на экране нечего.
    const bare: Answer = { ...answer, id: 'И9', probe: { outcome: 'clean', was: 'yes', places: [], flaws: [] } };
    expect([told({}, { И8: bare }), told({}, {}), told({}, { И8: answer, И9: bare }, ['И8', 'И9'])]).toEqual([false, false, false]);
    // Вторая проверка уже сошлась: о ней рассказывать нечего.
    expect([told({}, { И8: answer, И9: { ...bare, verdict: 'yes' } }, ['И8', 'И9']), told({}, { И8: { ...answer, verdict: 'yes' } })]).toEqual([true, false]);
  });
  it('место приняли или исправили, а в тексте оно осталось — говорим об этом и текст не прячем', () => {
    const other: Flaw = { ...flaw, what: 'Папка чистится молча.', line: 40, quote: 'wipe(dir)' };
    const q = (places?: Record<string, Flaw[]>, text = `${flaw.what} ${other.what}`) => ({ plan: { checks: ['И8'] } as unknown as QuestPlan, text, ...(places ? { places } : {}) });
    const both = (places?: Record<string, Flaw[]>, answers: Answers = { И8: answer }) => [isStale({ answers }, q(places)), isTold({ answers }, q(places))];
    expect([both(), both({ И8: [flaw] }), both({ И8: [flaw, other] })]).toEqual([[false, true], [false, true], [true, false]]);
    expect(both({ И8: [flaw] }, { И8: { ...answer, verdict: 'yes' } })).toEqual([true, false]);
    // Из текста места уже ушли: говорить не о чем.
    expect([isStale({ answers: { И8: answer } }, q({ И8: [flaw, other] }, flaw.what)), isTold({ answers: { И8: answer } }, q({ И8: [flaw, other] }, flaw.what))]).toEqual([false, true]);
  });
  it('исключения отделены от остального', () => {
    expect(restOfProofs(answer)).toEqual([said]);
    expect(proofOf(flaw)).toEqual({ ...answer.evidence[0], rank: { word: 'критично', bad: true }, under: ['Опасно, отдельно не перепроверено'] });
    expect(flawsOf(answer)).toEqual({ flaws: [flaw], listed: true });
    // Своё объяснение ответа не прячем.
    expect(flawsOf({ ...answer, why: 'Почти везде есть отмена' }).listed).toBe(false);
    // Модель назвала больше, чем подтвердилось: её слова остаются на экране.
    expect(flawsOf({ ...answer, why: 'Отмена есть почти везде. Кроме: Запись удаляется без вопроса; Папка не возвращается.' }).listed).toBe(false);
    const { probe: _, ...plain } = answer;
    expect(restOfProofs(plain)).toEqual(answer.evidence);
    expect(flawsOf(plain)).toEqual({ flaws: [], listed: false });
  });
  it('список исключений полный, даже если в доказательства вошли не все', () => {
    const more = { ...flaw, what: 'Папка удаляется без вопроса.', file: 'c.ts' };
    expect(flawsOf({ ...answer, probe: { ...answer.probe!, flaws: [flaw, more] } })).toEqual({ flaws: [flaw, more], listed: true });
    expect(flawsOf({ ...answer, why: 'Почти везде есть отмена' }).listed).toBe(false);
    expect(flawsOf({ ...answer, probe: { ...answer.probe!, outcome: 'clean' } })).toEqual({ flaws: [], listed: false });
    expect(flawsOf(undefined)).toEqual({ flaws: [], listed: false });
  });
  it('причина отказа не повторяет сказанное в проверках, остальное остаётся', () => {
    expect(restOf('Нет А. Нет Б.', ['Нет А.', 'Нет Б.'])).toBe('');
    expect(restOf('Нет А. Свежую версию взять не вышло', ['Нет А.', ''])).toBe('Свежую версию взять не вышло');
    expect(restOf('Цена $& и $1', ['Нет А'])).toBe('Цена $& и $1');
  });
  it('отступы цитаты выровнены, слова не меняются', () => {
    expect(aligned('let a = B()\n        a.x = 1\n        a.y = 2')).toBe('let a = B()\na.x = 1\na.y = 2');
    expect(aligned('if a {\n            Button()\n                .small()')).toBe('if a {\n  Button()\n      .small()');
    expect(aligned('if a {\n        go()\n    }')).toBe('if a {\n    go()\n}');
    expect(aligned('    if a {\n        go()\n    }')).toBe('if a {\n    go()\n}');
    expect(aligned('  one line ')).toBe('one line');
  });
});

describe('слова и числа', () => {
  it('склонения', () => expect([1, 2, 5, 11, 21, 112].map((n) => plural(n, 'файл', 'файла', 'файлов'))).toEqual(['1 файл', '2 файла', '5 файлов', '11 файлов', '21 файл', '112 файлов']));
  it('даты', () => {
    const now = new Date(2026, 11, 20, 0, 30).getTime();
    expect(day(new Date(2026, 11, 20, 0, 5).toISOString(), now)).toBe('сегодня');
    expect(day(new Date(2026, 11, 19, 23, 50).toISOString(), now)).toBe('вчера');
    expect(day(new Date(2025, 2, 3).toISOString(), now)).toBe('3 марта 2025');
  });
  it('что делает характеристика: намерение, а без него — действие и файл', () => {
    const s = (p: Partial<StatProgress>): StatProgress => ({ stat: 'ui', state: 'running', step: null, why: null, mode: null, note: null, steps: 0, startedAt: null, endedAt: null, ...p });
    expect(stepText(s({}))).toBe('читает проект');
    expect(stepText(s({ step: 'src/ui/screens/HeroCard.tsx' }))).toBe('читает screens/HeroCard.tsx');
    expect(stepText(s({ step: 'README.md', mode: 'hunt' }))).toBe('исключения: читает README.md');
    expect(stepText(s({ step: 'ищет по коду', mode: 'second' }))).toBe('второе мнение: ищет по коду');
    expect(stepText(s({ mode: 'hunt' }))).toBe('ищет исключения');
    const full = s({ step: 'src/a.ts', why: 'проверяет отмену', mode: 'hunt' });
    expect(stepTip(full)).toBe('исключения: проверяет отмену\nsrc/a.ts');
    expect(stepTip(s({ step: 'ищет по коду', why: 'ищет ввод' }))).toBe('ищет ввод');
  });
  it('в бесплатном пересчёте никто не читает', () => expect([T.run.reading(3), T.run.reading(2, true)]).toEqual(['Сейчас читает: 3', 'Сейчас считает: 2']));
  it('время и модели', () => {
    expect([duration(5_000), duration(125_000), duration(3_700_000)]).toEqual(['5 с', '2 мин 5 с', '1 ч 1 мин']);
    expect(['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'gpt-5.5', 'свой'].map(fullModel)).toEqual(['Opus 5.5', 'Haiku 4.5', 'gpt-5.5', 'свой']);
  });
});

describe('полоса характеристики', () => {
  const ends = (stat: Stat, v: Verdict[]): number[] => { const a = Object.fromEntries(KIT.of(stat).map((c, i) => [c.id, { id: c.id, verdict: v[i], judge: { by: 'program' } }])) as unknown as Answers; return barEnds({ type: 'app', stage: 'all', off: [], answers: a }, stat, statLevel(KIT, stat, a)); };
  it('непроверенное занимает свою долю из десяти делений, а не деление на проверку', () => {
    expect(ends('stk', ['yes', 'yes', 'yes', 'unknown'])).toEqual([6, 6, 10]);
    expect(ends('stk', ['yes', 'yes', 'no', 'unknown'])).toEqual([5, 5, 8]);
    expect(ends('stk', ['na', 'na', 'na', 'na'])).toEqual([0, 0, 0]);
    expect(barEnds({ type: 'app', stage: 'all', off: [], answers: {} }, 'stk', statLevel(KIT, 'stk', {}))).toEqual([0, 0, 10]);
  });
  it('при любых ответах ранение и непроверенное видны, а «нет» не прячется', () => {
    for (const stat of STATS) for (let n = 0; n < 5 ** KIT.of(stat).length; n += KIT.of(stat).length > 8 ? 1_009 : KIT.of(stat).length > 6 ? 97 : 7) {
      const v = KIT.of(stat).map((_, i) => (['yes', 'almost', 'no', 'unknown', 'na'] as const)[Math.floor(n / 5 ** i) % 5]!);
      const [on, wound, unknown] = ends(stat, v) as [number, number, number];
      const seen = [wound > on, unknown > wound, unknown <= 10, unknown < 10];
      const no = KIT.of(stat).map((c, i) => (v[i] === 'no' ? c.wound : null));
      const all = v.every((x) => x === 'na');
      expect([stat, v, ...seen.slice(0, 3), all || seen[3] || !no.includes(false)]).toEqual([stat, v, no.includes(true), v.includes('unknown'), true, true]);
    }
  });
});

describe('состояние раздела настроек', () => {
  it('исполнители', () => {
    const of = (states: RunnerView['state'][], runnersAt: string | null = 'x') => runnersNote({ runners: states.map((state) => ({ state }) as RunnerView), runnersAt });
    expect(of([], null)).toEqual({ text: 'Ищем программы' });
    expect(of([])).toEqual({ text: 'Никто не подключён', tone: 'bad' });
    expect([of(['ready', 'login']), of(['ready', 'limit', 'ready'], null)]).toEqual([{ text: 'Готов 1 из 2' }, { text: 'Готовы 2 из 3' }]);
    expect(of(['limit', 'login'])).toEqual({ text: 'Лимит исчерпан' });
    for (const s of ['missing', 'login', 'old', 'offline'] as const) expect(of([s])).toEqual({ text: 'Никто не готов', tone: 'bad' });
  });
  it('данные и сеть: беда с GitHub важнее выключенной сверки', () => {
    const of = (state: GithubView['state'], net: boolean) => dataNote({ github: { state, login: null, note: null }, settings: { net } as AppState['settings'] }).text;
    for (const net of [true, false]) expect([of('login', net), of('missing', net), of('offline', net)]).toEqual(['Нет входа в GitHub', 'gh не установлен', 'GitHub не отвечает']);
    expect([of('ready', true), of('unknown', true), of('ready', false), of('unknown', false)]).toEqual(['GitHub подключён', 'Узнаём про GitHub', 'Без сверки с интернетом', 'Без сверки с интернетом']);
  });
  it('о программе: без связи при проверке не пугаем', () => {
    const of = (phase: UpdateView['phase'], at?: 'check' | 'load' | 'install') => aboutNote({ version: '0.1.0', phase, next: '0.2.0', percent: 0, checkedAt: null, failed: at ? { at, why: 'offline' } : null });
    expect(aboutNote(null)).toBeNull();
    for (const p of ['source', 'place', 'idle', 'checking', 'current'] as const) expect(of(p)).toEqual({ text: 'Версия 0.1.0' });
    for (const p of ['found', 'loading', 'verifying'] as const) expect(of(p)).toEqual({ text: 'Вышла 0.2.0' });
    expect([of('ready'), of('installing')]).toEqual([{ text: 'Готова 0.2.0', tone: 'ok' }, { text: 'Обновляем до 0.2.0' }]);
    expect([of('failed', 'check'), of('failed', 'load'), of('failed', 'install')]).toEqual([{ text: 'Версия 0.1.0' }, { text: 'Не обновилась', tone: 'bad' }, { text: 'Не обновилась', tone: 'bad' }]);
  });
});

describe('обычное время оценки', () => {
  const by = { runner: 'claude' as const, model: 'opus', effort: 'high' };
  const MIN = 60_000;
  const run = (min: number, more: Partial<RunRecord> = {}): RunRecord => ({ id: 'r', reason: 'assess', at: '2026-12-20T10:00:00.000Z', ms: min * MIN, by, stats: STATS.slice(0, 4), asked: 4, input: 0, output: 0, usd: null, ...more });
  const of = (...runs: RunRecord[]): HeroView[] => runs.map((r) => ({ runs: [r] }) as unknown as HeroView);
  it('считает только такие же и законченные', () => {
    expect(usual([], by, 4)).toBeNull();
    expect(usual(of(run(4.1), run(10.02)), by, 4)).toEqual({ from: 4, to: 10, runs: 2 });
    const others = [run(1, { by: { ...by, model: 'sonnet' } }), run(1, { by: { ...by, effort: 'low' } }), run(1, { by: { ...by, runner: 'codex' } }), run(1, { by: null }), run(1, { reason: 'recheck' }),
      run(1, { stats: STATS.slice(0, 5), asked: 5 }), run(1, { asked: 9 })];
    expect(usual(of(...others), by, 4)).toBeNull();
    // Старая запись не помнит, сколько просили: верим только полной.
    const { asked: _, ...old } = run(7);
    expect(usual(of(old), by, 4)).toBeNull();
    // Полной тогда была оценка девяти: новые характеристики этого не меняют.
    expect(usual(of({ ...old, stats: STATS.filter((s) => s !== 'tst').slice(0, 9) }), by, 9)).toEqual({ from: 7, to: 7, runs: 1 });
  });
  it('помнит пять последних', () => {
    const day = (d: number, min: number): RunRecord => run(min, { at: `2026-12-${d}T10:00:00.000Z` });
    expect(usual(of(day(10, 60), day(15, 5), day(14, 4), day(13, 3), day(12, 6), day(11, 7)), by, 4)).toEqual({ from: 3, to: 7, runs: 5 });
  });
  it('говорит словами', () => {
    expect(usualText({ from: 4, to: 10, runs: 2 }, 10 * MIN)).toBe('обычно 4–10 минут');
    expect(usualText({ from: 4, to: 10, runs: 2 }, 10 * MIN + 1)).toBe('дольше обычного: чаще 4–10 минут');
    expect(usualText({ from: 4, to: 4, runs: 3 })).toBe('обычно около 4 минут');
    expect(usualText({ from: 10, to: 10, runs: 1 }, 60 * MIN)).toBe('прошлая такая оценка: 10 минут');
    expect(usual(of(run(0.1)), by, 4)).toEqual({ from: 1, to: 1, runs: 1 });
  });
});

describe('переходы', () => {
  const id = 'a';
  const walk = (...all: Place[]): Place => all.reduce(enter);
  const stats: Place = { at: 'hero', id };
  const trials: Place = { at: 'hero', id, tab: 'trials' };
  const seen = { heroes: [{ id, type: 'app', stage: 'all', off: [] }] as unknown as HeroView[] };
  it('вкладка есть у каждого экрана героя, кроме настроек', () => {
    const of: [Place, string | null][] = [[stats, 'stats'], [{ at: 'hero', id, stat: 'sec' }, 'stats'], [trials, 'trials'], [{ at: 'assess', id }, 'stats'], [{ at: 'run', id }, 'stats'], [{ at: 'quest', id, quest: 'q' }, 'quests'], [{ at: 'trial', id }, 'trials'], [{ at: 'tune', id }, null], [{ at: 'armory' }, null], [{ at: 'add' }, null], [{ at: 'settings' }, null]];
    for (const [p, tab] of of) expect([p.at, tabOf(p)]).toEqual([p.at, tab]);
  });
  it('испытания → бой → задание и обратно тем же путём', () => {
    const quest = walk({ at: 'armory' }, stats, trials, { at: 'trial', id }, { at: 'quest', id, quest: 'q' });
    expect(nameOf(back(quest), seen)).toBe('Испытание');
    expect(back(back(quest))).toEqual(trials);
    expect(back(back(back(quest)))).toEqual({ at: 'armory' });
  });
  it('«назад» называет место: характеристика, вкладка, а без прошлого — вкладка экрана', () => {
    const from = (p: Place): string => nameOf(back(enter(p, { at: 'quest', id, quest: 'q' })), seen);
    expect([from({ at: 'hero', id, stat: 'sec' }), from(stats), from({ at: 'hero', id, tab: 'lessons' }), from({ at: 'armory' }), from({ at: 'hero', id: 'b', stat: 'sec' })]).toEqual(['Безопасность', 'Все характеристики', 'Все уроки', 'Все задания', 'Все задания']);
    expect([back({ at: 'hero', id, stat: 'sec' }), back(trials), back({ at: 'settings' }), back({ at: 'tune', id })]).toEqual([stats, { at: 'armory' }, { at: 'armory' }, { at: 'hero', id, tab: 'stats' }]);
  });
  it('ход оценки ведёт туда, откуда открыли форму; по кругу не ходим', () => {
    const sec: Place = { at: 'hero', id, stat: 'sec' };
    expect(back(walk(sec, { at: 'assess', id, stats: ['sec'] }, { at: 'run', id }))).toEqual(sec);
    let p = walk(sec, { at: 'quest', id, quest: 'q' });
    for (let i = 0; i < 20; i += 1) p = walk(p, { at: 'tune', id }, { at: 'assess', id }, { at: 'quest', id, quest: 'q' });
    expect(p).toEqual({ at: 'quest', id, quest: 'q', from: sec });
  });
  it('чего больше нет, заменяем: герой удалён, работа кончилась, задания нет; законченное остаётся', () => {
    const s = (quest: string | null, kind?: Job['kind']): Pick<AppState, 'heroes' | 'jobs'> => ({ heroes: [{ id, tasks: quest ? [{ id: 'q', state: quest }] : [] }] as unknown as HeroView[], jobs: kind ? [{ heroId: id, kind }] as Job[] : [] });
    expect(valid({ at: 'quest', id: 'b', quest: 'q' }, s(null))).toEqual({ at: 'armory' });
    expect(valid({ at: 'run', id, from: trials }, s(null))).toEqual(stats);
    expect(valid({ at: 'quest', id, quest: 'q' }, s(null))).toEqual({ at: 'hero', id, tab: 'quests' });
    // Одно задание не подменяет другое: убрали это — открываем список.
    expect(valid({ at: 'quest', id, quest: 'другое' }, s('sent'))).toEqual({ at: 'hero', id, tab: 'quests' });
    for (const [p, st] of [[{ at: 'quest', id, quest: 'q' }, s('done')], [{ at: 'run', id }, s(null, 'assess')], [{ at: 'trial', id, fresh: true }, s(null)], [{ at: 'settings' }, s(null)]] as [Place, ReturnType<typeof s>][]) expect(valid(p, st)).toBe(p);
    // Бой начат: вернёмся к итогу, а не к новой ставке.
    expect(valid({ at: 'trial', id, fresh: true, from: trials }, s(null, 'trial'))).toEqual({ at: 'trial', id, from: trials });
  });
  it('из полосы — туда, где героя оставили; открытый возвращается к характеристикам', () => {
    const left = new Map<string, Place>([['b', { at: 'quest', id: 'b', quest: 'q' }]]);
    expect([visit(trials, 'b', left), visit(trials, 'c', left), visit(trials, id, left), visit({ at: 'armory' }, 'b', left)]).toEqual([{ at: 'quest', id: 'b', quest: 'q' }, { at: 'hero', id: 'c' }, stats, { at: 'quest', id: 'b', quest: 'q' }]);
  });
});

it('цвета в стилях — только через переменные', () => {
  const own = readdirSync('src/ui/styles').filter((f) => f.endsWith('.css')).flatMap((f) => readFileSync(`src/ui/styles/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[\w-]+\s*:[^;}]*/g, '').split('\n').filter((l) => /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i.test(l)).map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  expect(own).toEqual([]);
});

describe('рисунки', () => {
  it('у каждого зверя на месте все вещи, трещины и вид без оценки', () => {
    const levels = Object.fromEntries(STATS.map((s) => [s, 8]));
    for (const beast of BEASTS) {
      const svg = knight({ beast, hue: 'blue', levels, wounds: ['sec', 'arm'], mode: 'ok', id: 'x' });
      for (const s of STATS) expect([beast, s, svg.includes(`data-part="${s}"`)]).toEqual([beast, s, true]);
      expect(svg).toContain('data-crack');
      expect(knight({ beast, hue: 'blue', levels: {}, wounds: [], mode: 'fog', id: 'x' })).not.toContain('data-crack');
      expect(outfit('bot', beast, 'blue', 'x')).not.toMatch(/undefined|NaN/);
      expect(svg).not.toMatch(/undefined|NaN/);
    }
  });
  it('эмблема читается на белом круге у каждого цвета', () => {
    for (const hue of HUES) for (const svg of [knight({ beast: 'owl', hue, levels: { arm: 8 }, id: 'x' }), outfit('web', 'owl', hue, 'x')]) {
      const [, circle, line] = /<circle cx="120" cy="175" r="2\d" fill="(#\w+)"\/><path d="[^"]+"(?: transform="[^"]+")? stroke="(#\w+)"/.exec(svg)!;
      expect([hue, contrast(hex(circle!), hex(line!)) >= 4.5]).toEqual([hue, true]);
    }
  });
  const piece = (svg: string, s: Stat): string => new RegExp(`<g data-part="${s}">(.*?)</g>(?=<|$)`).exec(svg)![1]!;
  it('дыра в знамени сквозная: фон за ней не закрашен', () => {
    const torn = knight({ beast: 'owl', hue: 'blue', levels: { rel: 3, ui: 5 }, wounds: ['rel', 'ui'], id: 'x' });
    expect(torn).not.toContain('var(');
    expect(torn.match(/evenodd/g)).toHaveLength(1);
  });
  it('рваное знамя не больше целого, порванный плащ не ниже земли', () => {
    const numbers = (d: string): number[] => d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    /** Самая широкая ткань: в знамени нет дуг и сокращённых команд, поэтому числа — пары координат. */
    const cloth = (level: number, wounds: Stat[]): number => Math.min(...numbers(/<path d="(M33 -10Q[^"]+)"/.exec(piece(knight({ beast: 'owl', hue: 'blue', levels: { rel: level }, wounds, id: 'x' }), 'rel'))![1]!.replace(/[ZV].*/, '')).filter((_, i) => i % 2 === 0));
    for (let level = 0; level <= 10; level++) {
      expect([level, cloth(level, ['rel']) >= cloth(level, [])]).toEqual([level, true]);
      const rags = numbers(/ d="([^"]+)"/.exec(piece(knight({ beast: 'owl', hue: 'blue', levels: { ui: level }, wounds: ['ui'], id: 'x' }), 'ui'))![1]!);
      expect([level, Math.max(...rags.filter((_, i) => i % 2 === 1)) <= 288]).toEqual([level, true]);
    }
  });
  it('поломка меняет саму вещь: каждая раненая отличается от целой того же уровня', () => {
    for (const s of STATS.filter((x) => x !== 'use')) for (const level of [2, 5, 9]) {
      const draw = (wounds: Stat[]): string => knight({ beast: 'owl', hue: 'blue', levels: Object.fromEntries(STATS.map((x) => [x, level])), wounds, id: 'x' });
      expect([s, level, draw([s]) === draw([])]).toEqual([s, level, false]);
    }
    const [torn, whole] = [['ui'], []].map((w) => piece(knight({ beast: 'owl', hue: 'blue', levels: { ui: 5 }, wounds: w as Stat[], id: 'x' }), 'ui'));
    // У лоскутов прямые края, у целого подола — плавные.
    expect([torn!.split('L').length > 10, whole!.includes('L')]).toEqual([true, false]);
  });
  it('вещь без данных бледная и среднего размера, а не самая слабая', () => {
    const draw = (levels: Partial<Record<Stat, number | null>>, unsure: Stat[]): string => knight({ beast: 'owl', hue: 'blue', levels, unsure, id: 'x' });
    for (const s of STATS) {
      const pale = draw({ [s]: null }, [s]);
      expect([s, pale.split('data-unsure').length - 1]).toEqual([s, 1]);
      expect([s, pale]).not.toEqual([s, draw({ [s]: 0 }, [])]);
      expect(pale).not.toMatch(/undefined|NaN/);
    }
    expect(draw({ sec: 0, rel: 0 }, [])).not.toContain('data-unsure');
    // Бледное — серое: ни цвета героя, ни золота, ни кожи.
    for (const s of STATS) for (const [, g] of draw({ [s]: null }, [s]).matchAll(/<g data-unsure="">(.*?)<\/g><\/g>/g)) for (const [color] of g!.matchAll(/#[0-9a-f]{6}/g)) {
      const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
      expect([s, color, Math.max(...rgb) - Math.min(...rgb) <= 16]).toEqual([s, color, true]);
    }
  });
  it('нет данных — это мало ответов или не спрашивали; «не подходит», чужая ступень и ранение — другое', () => {
    const none = { level: null, na: false, thin: false, total: 0, unknown: 0, wounds: [] as string[] };
    const stats = { ...Object.fromEntries(STATS.map((s) => [s, none])), sec: { ...none, total: 9, thin: true }, rel: { ...none, total: 4 }, ui: { ...none, total: 5, na: true }, sp: { ...none, total: 6, thin: true, wounds: ['С1'] }, arm: { ...none, total: 7, level: 0 } };
    const h = { level: { stats } } as unknown as HeroView;
    expect([...unsureOf(h)].sort()).toEqual(['rel', 'sec']);
    // Уровень подменили — вещь уже не бледная: крупный план «после» и лечение.
    expect(withLevels(lookOf(h), { sec: 2 })).toMatchObject({ levels: { sec: 2, rel: 4 }, unsure: ['rel'] });
    expect(levelsOf(h)).toMatchObject({ sec: 4, rel: 4, ui: null, sp: 2, arm: 0, ai: null });
  });
});

describe('места', () => {
  const [light, auto, dark] = readFileSync('src/ui/styles/tokens.css', 'utf8').split(/@media \(prefers-color-scheme: dark\)|:root\[data-theme='dark'\]/).map((b) => Object.fromEntries([...b.matchAll(/(--[\w-]+): ([^;]+);/g)].map((m) => [m[1]!, m[2]!]))) as [Record<string, string>, Record<string, string>, Record<string, string>];
  const TONES = ['sky', 'glow', 'far', 'mid', 'near'];

  it('тёмная тема одна: по системе и по выбору', () => expect(auto).toEqual(dark));
  it('на любом тоне читается текст и виден герой, а сам тон есть на экране', () => {
    for (const [name, theme] of [['светлая', light], ['тёмная', dark]] as const) for (const hue of HUES) for (const tone of TONES) {
      const c = oklch(...theme[`--tone-${tone}`]!.split(' ').map(Number) as [number, number], LAND_HUE[hue]);
      expect([name, hue, tone, c.every((v) => v > -0.001 && v < 1.001)]).toEqual([name, hue, tone, true]);
      expect(contrast(c, hex(theme['--fg']!)), `${name}, ${hue}, ${tone}: текст`).toBeGreaterThanOrEqual(4.5);
      if (tone === 'sky' || tone === 'far') expect(contrast(c, hex(HUE[hue])), `${name}, ${hue}, ${tone}: герой`).toBeGreaterThanOrEqual(2);
    }
  });
  it('зелёный прогресс читается на полу Оружейной', () => {
    for (const theme of [light, dark]) {
      const [a, b] = [hex(theme['--success']!), hex(theme['--fg']!)];
      expect(contrast(a.map((v, i) => v * 0.85 + b[i]! * 0.15) as [number, number, number], hex(theme['--border']!))).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('у каждого зверя своё место, краски — только тона', () => {
    const all = BEASTS.map(land);
    expect(new Set(all).size).toBe(BEASTS.length);
    for (const svg of all) {
      expect(svg).not.toMatch(/undefined|NaN|#/);
      expect([...svg.matchAll(/var\(--([\w-]+)\)/g)].every((m) => [...TONES, 'lamplight'].includes(m[1]!))).toBe(true);
    }
  });
});

describe('Оружейная', () => {
  const task = (key: string, wound = false): QuestPlan => ({ key, title: `Задание ${key}`, why: 'Почему', checks: [key], gains: [], wound }) as unknown as QuestPlan;
  it('ступень прячет чужие предложения и черновики, а взятое в работу видно всегда', () => {
    const hero = view({ quests: [task('И8'), task('Ц1'), { ...task('Б2'), checks: ['Б2', 'Р2'] }], tasks: [taken('Р6', { state: 'open', edited: true }), taken('С1')] });
    const of = (s: 'me' | 'circle' | 'all'): unknown => { const r = rowsOf(hero, s); return [r.offers.map((o) => o.plan.checks[0]), r.drafts.length, r.working.length]; };
    expect([of('me'), of('circle'), of('all')]).toEqual([[['И8', 'Б2'], 0, 1], [['И8', 'Б2'], 0, 1], [['И8', 'Ц1', 'Б2'], 1, 1]]);
  });
  const row = (plan: QuestPlan, more: Partial<FocusRow> = {}): FocusRow => ({ plan, places: null, size: 1, marks: [], ...more });
  const view = (more: Partial<HeroView>, levels: Partial<Record<Stat, [number | null, string[]?]>> = {}): HeroView => ({
    id: 'h', type: 'app', stage: 'all', off: [], name: 'Демо', tasks: [], left: null, quests: [], answers: {}, owner: [], sources: [{ kind: 'folder' }],
    focus: { by: 'rules', of: 9, picked: 5, left: 5, top: (more.quests ?? []).map((q) => row(q)), critical: [], aside: [] }, ...more,
    level: { level: 5, unknown: 0, wounds: [], stats: Object.fromEntries(STATS.map((s) => [s, { stat: s, na: false, level: levels[s]?.[0] === undefined ? 8 : levels[s][0], unknown: 0, wounds: levels[s]?.[1] ?? [] }])) },
  }) as unknown as HeroView;
  const taken = (key: string, more: Partial<TaskView> = {}): TaskView => ({ id: `q-${key}`, plan: task(key), text: '', state: 'sent', openedAt: null, works: [], ...more });
  const work = (label: string): Work => ({ label, path: `/${label}`, sourceId: 's', kind: 'folder', committed: true });
  const job = (kind: Job['kind']): Job => ({ id: 'j', heroId: 'h', kind, stats: [], quest: null, note: null }) as unknown as Job;

  it('раненые характеристики выше слабых, неизвестные в конце', () => {
    const order = weakFirst(view({}, { arm: [7, ['Н10']], sec: [4, ['Б2']], rel: [1], tst: [null] }));
    expect(order.slice(0, 3)).toEqual(['sec', 'arm', 'rel']);
    expect(order.at(-1)).toBe('tst');
    expect([...order].sort()).toEqual([...STATS].sort());
  });
  it('неподходящая характеристика — последняя, и знак у неё свой', () => {
    const h = view({}, { rel: [1], tst: [null], ai: [null] });
    h.level.stats.ai.na = true;
    expect(weakFirst(h).slice(-2)).toEqual(['tst', 'ai']);
    expect([h.level.stats.rel, h.level.stats.tst, h.level.stats.ai].map(levelText)).toEqual(['1', '?', '–']);
  });
  it('задание в работе стоит первым и не повторяется; остальные открываются сразу, что бы ни было в работе', () => {
    for (const state of ['sent', 'failed'] as const) {
      const lines = linesOf(view({ quests: [task('a', true), task('b'), task('c')], tasks: [taken('b', { state })] }), []);
      expect(lines.map((l) => [l.title, l.show])).toEqual([['Задание b', undefined], ['Задание a', 'a'], ['Задание c', 'c']]);
      expect(lines[0]!.to).toEqual({ at: 'quest', id: 'h', quest: 'q-b' });
      expect(new Set(lines.map((l) => l.key)).size).toBe(3);
    }
  });
  it('несколько в работе — одна строка к списку, выше остальных, если есть что проверить', () => {
    const lines = linesOf(view({ quests: [task('a'), task('c', true)], tasks: [taken('a'), taken('b', { works: [work('demo')] }), taken('d', { state: 'done' })] }), []);
    expect(lines.map((l) => [l.title, l.rank])).toEqual([['В работе 2 задания', 1], ['Задание c', 3]]);
    expect(lines[0]).toMatchObject({ why: 'Задание a; Задание b', to: { at: 'hero', id: 'h', tab: 'quests' } });
  });
  it('список: предложение уходит, когда все его проверки в работе; урок и атака его не прячут', () => {
    const of = (more: Partial<HeroView>): unknown[] => { const r = rowsOf(view(more)); return [r.working.length, r.offers.map((o) => o.plan.key), r.drafts.length, r.count]; };
    const pair = { ...task('Б2+Т1'), checks: ['Б2', 'Т1'] };
    expect(of({ quests: [task('a')], tasks: [taken('a')] })).toEqual([1, [], 0, 1]);
    expect(of({ quests: [task('a')], tasks: [taken('a', { lesson: { teacher: 't', check: 'a' } })] })).toEqual([1, ['a'], 0, 2]);
    expect(of({ quests: [task('К6')], tasks: [taken('К6', { id: '1', attackId: '1' }), taken('К6', { id: '2', attackId: '2' })] })).toEqual([2, ['К6'], 0, 3]);
    expect(of({ quests: [pair], tasks: [taken('Т1')] })).toEqual([1, ['Б2+Т1'], 0, 2]);
    expect(of({ quests: [task('Т1')], tasks: [{ ...taken('Б2+Т1'), plan: pair }] })).toEqual([1, [], 0, 1]);
    // К взятому позже присоединилась ещё одна проверка: ключ прежний, второй строки нет.
    expect(of({ quests: [{ ...pair, checks: ['Б2', 'Т1', 'Т2'] }], tasks: [{ ...taken('Б2+Т1'), plan: pair }] })).toEqual([1, [], 0, 1]);
    // Открытое без правок и засчитанное строк не добавляют.
    expect(of({ quests: [task('a')], tasks: [taken('a', { state: 'open' }), taken('b', { state: 'done' })] })).toEqual([0, ['a'], 0, 1]);
  });
  it('черновик помечен у своего предложения, а без него стоит своей строкой', () => {
    const draft = (key: string, more: Partial<TaskView> = {}): TaskView => taken(key, { state: 'open', edited: true, ...more });
    const r = rowsOf(view({ quests: [task('a'), task('b')], tasks: [draft('a'), draft('c'), draft('b', { id: 'l', lesson: { teacher: 't', check: 'b' } })] }));
    expect(r.offers.map((o) => [o.plan.key, o.draft])).toEqual([['a', true], ['b', false]]);
    expect(r.drafts.map((q) => q.id)).toEqual(['q-c', 'l']);
    expect([r.working.length, r.count]).toEqual([0, 4]);
  });
  it('попутное не считаем и на главную не зовём; его черновик виден, а строка без задания ведёт на проверку', () => {
    const h = view({ focus: { by: 'model', of: 9, picked: 2, left: 2, top: [row(task('a')), row(task('b'), { marks: ['blank'], link: true })], critical: [row(task('c', true))], aside: [row(task('d')), row(task('e'))] }, tasks: [taken('e', { state: 'open', edited: true })] });
    const r = rowsOf(h);
    expect([r.offers.map((o) => o.plan.key), r.top.length, r.aside.map((x) => x.plan.key), r.drafts.map((q) => q.id), r.count]).toEqual([['a', 'c'], 2, ['d'], ['q-e'], 4]);
    expect(linesOf(h, []).map((l) => l.title)).toEqual(['Задание c', 'Задание a', 'Задание e']);
  });
  it('отобранное сделано — полоса внизу говорит об этом, но не при оставшемся критичном и не по правилам', () => {
    const over = { by: 'model' as const, of: 9, picked: 2, left: 0, top: [], critical: [], aside: [row(task('d'))] };
    const see = (focus: HeroView['focus']): boolean[] => { const h = view({ focus }); return [finished(h), hasNext(h)]; };
    expect(see(over)).toEqual([true, true]);
    expect(see({ ...over, critical: [row(task('c', true), { link: true })] })).toEqual([false, false]);
    expect(see({ ...over, by: 'rules' })).toEqual([false, false]);
  });
  it('пробитые места взяли все — «Научить тесты» в отобранном не предлагаем', () => {
    const focus = { by: 'rules' as const, of: 1, picked: 1, left: 1, top: [row(task('К6'))], critical: [], aside: [] };
    expect([rowsOf(view({ focus })).count, rowsOf(view({ focus, quests: [task('К6')] })).count]).toEqual([0, 1]);
  });
  it('остался один черновик — на главной он виден', () => {
    const lines = linesOf(view({ tasks: [taken('a', { state: 'open', edited: true })] }), []);
    expect(lines.map((l) => [l.title, l.to])).toEqual([['Задание a', { at: 'quest', id: 'h', quest: 'q-a' }]]);
  });
  it('у задания в работе сказано, где видны изменения и почему не засчитано', () => {
    expect([taken('a'), taken('a', { works: [work('demo')] }), taken('a', { works: [work('demo'), work('fix')] }), taken('a', { state: 'failed', reason: 'Нет вопроса', works: [work('demo')] }), taken('a', { state: 'checking' }), taken('a', { reason: 'Вы остановили проверку' })].map((q) => workText(view({}), q)))
      .toEqual(['Изменений пока не видно', 'Вижу изменения: demo', 'Вижу изменения в 2 местах', 'Пока не засчитано. Нет вопроса', 'Проверяю работу', 'Вы остановили проверку. Изменений пока не видно']);
  });
  it('общая проверка: что можно отправить, какое по счёту задание идёт, чем кончилось', () => {
    const batch = { by: null, work: '/p', left: ['q-b', 'q-c'], accepted: 1, refused: 0, failed: 1, live: true };
    const h = view({ batch, tasks: [taken('a', { works: [work('demo')] }), taken('b', { state: 'checking', works: [work('demo')] }), taken('c')] });
    expect(checkable(h).map((q) => q.id)).toEqual(['q-a']);
    const job = { kind: 'recheck', quest: 'q-b' } as Job;
    expect([batchText(h, job), batchText(h, { ...job, quest: 'q-a' }), batchText(view({}), job)]).toEqual(['Задание 3 из 4', null, null]);
    expect([[3, 1, 0], [2, 0, 1], [0, 0, 2]].map(([accepted, refused, failed]) => batchDone({ ...batch, accepted: accepted!, refused: refused!, failed: failed! }))).toEqual(['Проверено 4: засчитано 3, не засчитано 1', 'Проверено 2: засчитано 2, не проверено 1', 'Не проверено 2']);
    expect(workText(h, taken('b', { state: 'checking', queued: 2 }))).toBe('Ждёт проверки');
    // Проверка началась — её экран больше не нужен.
    const at: Place = { at: 'checkAll', id: h.id };
    expect(valid(at, { heroes: [h], jobs: [] })).toEqual({ at: 'hero', id: h.id, tab: 'quests' });
    expect(valid(at, { heroes: [view({})], jobs: [] })).toBe(at);
  });
  it('не хватает только слова владельца — так и сказано; осталось место, ждёт возражение или есть другая проверка — «не засчитано»', () => {
    const said = (verdict: string): object => ({ verdict, why: '' });
    const at = (more: object, q: Partial<TaskView> = {}): string | undefined => askedOf(view({ owner: ['Н10'], answers: { Н10: said('unknown') }, ...more } as unknown as Partial<HeroView>), taken('Н10', { state: 'failed', ...q }));
    expect(at({})).toBe('Н10');
    expect(workText(view({ owner: ['Н10'] }), taken('Н10', { state: 'failed', reason: 'Чатов нет' }))).toMatch(/^Нужен ваш ответ\. .*чаты.*ответьте сами$/);
    expect(workText(view({ owner: ['Н10'], sources: [] }), taken('Н10', { state: 'failed' }))).toMatch(/вышло\. Ответьте сами$/);
    expect(at({}, { state: 'sent' })).toBeUndefined();
    expect(at({ owner: [] })).toBeUndefined();
    expect(at({}, { places: { Н10: [{ what: 'Пропадает', harm: true, file: 'a.md', quote: 'x' }] } })).toBeUndefined();
    expect(at({ objections: [{ check: 'Н10', kind: 'checked', flaw: null, why: 'п', agent: 'x', at: '' }] })).toBeUndefined();
    const pair = { plan: { ...task('Н10'), checks: ['И8', 'Н10'] } };
    expect(at({ answers: { Н10: said('unknown'), И8: said('no') } }, pair)).toBeUndefined();
    expect(at({ answers: { Н10: said('unknown'), И8: said('yes') } }, pair)).toBe('Н10');
  });
  it('доля готового есть у оценки и загрузки, у остального её не знаем', () => {
    const stats = ['done', 'done', 'running', 'failed'].map((state) => ({ state })) as unknown as Job['stats'];
    expect([{ ...job('assess'), stats }, { ...job('assess'), done: null }, { ...job('download'), done: 0.4 }, { ...job('trial'), done: null }].map(partOf)).toEqual([0.5, null, 0.4, null]);
  });
  it('идущая проверка выше всего, перепроверку задания дважды не показываем', () => {
    const h = view({ quests: [task('a')], tasks: [taken('b')] });
    expect(linesOf(h, [job('assess')]).map((l) => [l.to.at, l.show])).toEqual([['run', undefined], ['quest', undefined], ['hero', 'a']]);
    const check = { ...job('recheck'), quest: 'q-b' };
    expect(linesOf(h, [check]).map((l) => l.title).slice(1)).toEqual(['Задание a']);
    expect(linesOf(h, [check])[0]!.to).toEqual({ at: 'quest', id: 'h', quest: 'q-b' });
    // Проверяют одно, а в работе ещё одно: его видно.
    expect(linesOf(view({ tasks: [taken('b', { state: 'checking' }), taken('c')] }), [check]).map((l) => l.title)).toEqual(['Проверяю работу', 'Задание c']);
    expect(linesOf(h, [{ ...job('assess'), heroId: 'другой' }])[0]!.title).toBe('Задание b');
  });
  it('дела разных героев: начатое, ранения, продукты для всех, у кого критичного больше; идущее само — в конце', () => {
    const shelf = (key: string, s: 'critical' | 'important' | 'rest', wound = false): QuestPlan => ({ ...task(key, wound), shelf: s });
    const h = (id: string, more: Partial<HeroView>): HeroView => view({ id, ...more });
    const squad = [
      h('идёт', { quests: [shelf('a', 'critical', true)] }), h('мелочь', { quests: [shelf('a', 'rest')] }), h('важно', { quests: [shelf('a', 'important')] }),
      h('себе', { stage: 'me', quests: [shelf('a', 'critical')] }), h('одно', { quests: [shelf('a', 'critical')] }), h('два', { quests: [shelf('a', 'critical'), shelf('b', 'critical')] }),
      h('рана', { stage: 'me', quests: [shelf('a', 'critical', true)] }), h('взято', { tasks: [taken('a')] }),
    ];
    const lines = squad.map((x) => linesOf(x, [{ ...job('assess'), heroId: 'идёт' }])[0]!).sort(byUrgency);
    expect(lines.map((l) => l.hero.id)).toEqual(['взято', 'рана', 'два', 'одно', 'себе', 'важно', 'мелочь', 'идёт']);
    expect(squad.map((x) => criticalOf(rowsOf(x)))).toEqual([1, 0, 0, 1, 1, 2, 1, 0]);
  });
  it('сданное ждёт проверки само: ни главной кнопки, ни первого места', () => {
    const sent = taken('b', { state: 'checking', queued: 2, works: [work('demo')] });
    expect(linesOf(view({ tasks: [sent] }), []).map((l) => [l.rank === RUNNING, l.label])).toEqual([[true, 'Открыть']]);
    // Рядом взятое, где уже есть что проверить: оно рук просит.
    expect(linesOf(view({ tasks: [sent, taken('c', { works: [work('demo')] })] }), [])[0]!.rank).toBe(1);
  });
  it('критичный черновик не прячется за мелким предложением', () => {
    const draft = taken('c', { state: 'open', edited: true, plan: { ...task('c'), shelf: 'critical' } });
    expect(linesOf(view({ quests: [{ ...task('a'), shelf: 'rest' }], tasks: [draft] }), []).map((l) => l.title)).toEqual(['Задание c', 'Задание a']);
  });
  it('сделанное задание местом не занимает', () => expect(linesOf(view({ quests: [task('a')], tasks: [taken('b', { state: 'done' })] }), []).map((l) => l.show)).toEqual(['a']));
});

describe('почему изменился уровень', () => {
  const item = (cause: Cause, from: Verdict = 'yes', to: Verdict = 'no'): ChangeItem => ({ check: 'Б3', from, to, cause });
  const change = (more: Partial<Change>): Change => ({ at: new Date().toISOString(), stat: 'sec', from: 6, to: 3, note: 'Оценка', ...more });
  it('заголовок, дата и код', () => {
    const c = change({ code: 'same', items: [item('search'), item('search'), item('strict', 'almost'), item('split', 'almost', 'unknown')] });
    expect(whyTitle(c)).toBe('Было 6, стало 3: проверка стала строже');
    expect(whyUnder(c)).toBe('Сегодня. Файлы с прошлой проверки не менялись');
    expect(whyLine(c)).toBe('Проверка стала строже: 3 ответа из 4. Файлы с прошлой проверки не менялись');
    expect(whyUnder(change({ items: [item('unsure')] }))).toBe('Сегодня');
  });
  it('две причины, одна на всех, ожидание и старая запись', () => {
    expect(whyLine(change({ items: [item('code'), item('again')] }))).toBe('Изменились файлы и модель ответила иначе: 2 ответа');
    expect(whyLine(change({ code: 'touched', items: [item('code')] }))).toBe('Изменились файлы: 1 ответ');
    expect(whyLine(change({ code: 'touched', items: [item('missed')] }))).toBe('Нашлось то, что раньше пропустили: 1 ответ. Связанные файлы менялись');
    expect(whyLine(change({ items: [item('trial')] }))).toBe('Показало испытание: 1 ответ');
    expect(whyTitle(change({ items: [item('rules', 'yes', 'unknown')] }))).toBe('Было 6, стало 3: условия проверки изменились, нужна новая оценка');
    expect(whyLine(change({}))).toBe('Причину тогда не записывали');
  });
  it('перестало подходить и стало подходить', () => {
    expect(whyTitle(change({ to: null, items: [item('data', 'yes', 'na')] }))).toBe('Было 6, теперь без числа: появились новые данные');
    expect(whyTitle(change({ from: null, to: 5, items: [item('code', 'na', 'yes')] }))).toBe('Раньше числа не было, стало 5: изменились файлы');
  });
});

describe('путь героя', () => {
  const now = new Date(2026, 11, 21, 18).getTime();
  const at = (days: number, hour = 0): string => new Date(now - days * 86_400_000 + hour * 3_600_000).toISOString();
  const item = (check: string, own: boolean, up = true): PathItem => ({ check, from: up ? 'no' : 'yes', to: up ? 'yes' : 'no', cause: own ? 'code' : 'rules', ...(own ? { own: true } : {}) });
  const step = (days: number, from: number | null, to: number, more: Partial<Step> = {}): Step => ({ at: at(days), from, to, note: 'Оценка', title: '', of: 73, items: [], ...more });
  const frame = { left: 0, right: 300, top: 20, bottom: 120 };

  it('один день — одна точка, а начало с ним не склеивается', () => {
    const dots = dotsOf([step(0, null, 20, { at: at(0, -3) }), step(0, 20, 22, { at: at(0, -2), items: [item('Б1', true)] }), step(0, 22, 21, { at: at(0, -1), items: [item('Б2', false, false)] })], now);
    expect(dots.map((d) => [d.from, d.to, d.own])).toEqual([[null, 20, false], [20, 21, true]]);
    const drawn = draw(dots, frame, now).dots;
    expect([drawn[0]!.x, drawn[1]!.x]).toEqual([0, 300]);
    expect(drawn.every((d) => d.shown)).toBe(true);
  });
  it('старше трёх месяцев — только начало линии, без кружка', () => {
    const dots = dotsOf([step(120, 5, 8), step(100, 8, 10), step(45, 10, 12, { items: [item('Б1', true)] })], now);
    expect(dots.map((d) => [d.to, d.before])).toEqual([[10, true], [12, false]]);
    const line = draw(dots, frame, now);
    expect(line.dots.map((d) => [Math.round(d.x), d.shown])).toEqual([[0, false], [150, true]]);
  });
  it('200 шагов не сливаются: кружки не ближе 12 px, первый и последний видны', () => {
    const path = [step(89, null, 1), ...Array.from({ length: 199 }, (_, i) => step(88 - (i * 88) / 198, i % 40, (i + 1) % 40, { items: [item('Б1', true)] }))];
    const shown = draw(dotsOf(path, now), frame, now).dots.filter((d) => d.shown);
    expect(shown.length).toBeGreaterThan(10);
    expect([shown[0]!.x, shown.at(-1)!.x]).toEqual([0, 300]);
    for (let i = 1; i < shown.length; i++) expect(shown[i]!.x - shown[i - 1]!.x).toBeGreaterThanOrEqual(12);
  });
  it('шаг не от работы — пунктир; маленький шаг не выглядит скачком', () => {
    const line = draw(dotsOf([step(10, null, 23), step(5, 23, 24, { items: [item('Б1', false)] })], now), frame, now);
    expect(line.dash).toMatch(/^M150 /);
    expect(line.dots[0]!.y - line.dots[1]!.y).toBeCloseTo(10);
    expect(JSON.stringify(line)).not.toMatch(/NaN|Infinity|null/);
  });
  it('числа у краёв не лежат на линии: упавший уровень подписан под прежним, а не над ним', () => {
    const label = (path: Step[]): { own: number; was: number; x: number; y: number } => { const { dots } = draw(dotsOf(path, now), frame, now); return { own: dots.at(-1)!.y, was: dots.at(-2)!.y, ...nowLabel(dots, 307, path.at(-1)!.to!) }; };
    for (const to of [23, 14, 4]) {
      const l = label([step(1, null, 24), step(0, 24, to, { items: [item('Б1', false, false)] })]);
      expect([l.x, l.y], String(to)).toEqual([290, l.own + 4]);
      // Верх цифр на 9 px выше их основания.
      expect(l.y - 9 - l.was, String(to)).toBeGreaterThan(4);
    }
    const up = label([step(1, null, 24), step(0, 24, 30, { items: [item('Б1', true)] })]);
    expect([up.x, up.y]).toEqual([307, up.own - 11]);
    // Просвета под линией нет — число над ней.
    const slight = label([step(30, null, 10), step(9, 10, 25), step(0, 25, 24)]);
    expect([slight.x, slight.y]).toEqual([307, slight.was - 11]);
    // Уровень давно не менялся: линия идёт к краю, точка осталась слева.
    const { dots } = draw(dotsOf([step(60, null, 30), step(40, 30, 20)], now), frame, now);
    expect(nowLabel(dots, 307, 20)).toEqual({ x: 307, y: dots[1]!.y - 11 });
    // Несколько шагов у самого края: число слева от них, на высоте своей точки.
    const crowd = label([step(80, null, 20), step(5, 20, 40), step(3, 40, 28), step(0, 28, 23)]);
    expect(crowd.y).toBe(crowd.own + 4);
    expect(crowd.x).toBeLessThan(draw(dotsOf([step(80, null, 20), step(5, 20, 40)], now), frame, now).dots[1]!.x);
    // Частые шаги у края: рядом с точкой места нет, а на дальнем склоне число читалось бы как чужое. Стоит над пиком.
    const peak = [[240, 80], [252, 66], [264, 58], [276, 50], [288, 42], [300, 56]].map(([x, y]) => ({ x: x!, y: y!, shown: true }));
    expect(nowLabel(peak, 307, 32)).toEqual({ x: 307, y: 31 });
    expect(above(dots, dots[1]!, 150, 200)).toBe(dots[1]!.y - 11);
  });
  it('подсказка называет работу и остальное по отдельности', () => {
    const [first, mixed] = dotsOf([step(18, null, 17), step(8, 17, 20, { note: 'Задание', title: 'Записать откат', items: [item('Б1', true)] }), step(8, 20, 13, { at: at(8, 1), note: 'Новые условия', items: [item('И1', false, false)] })], now);
    expect(dotText(first!, now)).toEqual({ title: '3 декабря: путь начался с 17', lines: [] });
    expect(dotText(mixed!, now)).toEqual({ title: '13 декабря: 17 → 13', lines: ['Задание «Записать откат»: Безопасность', 'Условия проверки изменились: Интерфейс. В прогресс не входит'] });
  });
  it('смену ступени в тот же день называем первой и ни с чем не смешиваем', () => {
    const staged = step(1, 40, 31, { note: 'Теперь для своих', stage: 'circle', of: 90 });
    const only = dotsOf([step(9, null, 40), staged], now).at(-1)!;
    expect(dotText(only, now).lines).toEqual(['Теперь для своих: сменился набор проверок. В прогресс не входит']);
    // Работа за тот же день объяснена целиком: «оценили впервые» здесь было бы неправдой.
    const both = dotsOf([step(9, null, 40), staged, step(1, 31, 32, { of: 100, items: [item('И1', true)] })], now).at(-1)!;
    expect(dotText(both, now).lines).toEqual(['Теперь для своих: сменился набор проверок. В прогресс не входит', 'Ваша работа: Интерфейс']);
  });
  it('первая оценка вместе с работой названа отдельно', () => {
    const [dot] = dotsOf([step(1, 0, 18, { items: [item('И1', true)] })], now);
    expect(dotText(dot!, now).lines).toEqual(['Ваша работа: Интерфейс', 'Часть оценили впервые. В прогресс не входит']);
  });
  it('шаги, записанные при ушедших вперёд часах, линию не ломают', () => {
    const line = draw(dotsOf([step(-9, null, 20), step(-8, 20, 22), step(0, 22, 23)], now), frame, now);
    expect(line.dots.every((d, i) => d.x >= (line.dots[i - 1]?.x ?? 0) && d.x <= 300)).toBe(true);
    expect(JSON.stringify(line)).not.toMatch(/NaN|Infinity|null/);
  });
  it('строка под уровнем: прогресс, давно не проверяли, без роста, дата', () => {
    const line = (sum: number, days: number, checked: number, more: Partial<HeroView> = {}, grewAt: string | null = null): string | undefined => growthText({ growth: { sum, days, grewAt }, assessedAt: at(checked), runs: [], trials: [], path: [step(days, null, 20)], ...more }, now)?.text;
    expect([line(19, 30, 40), line(-3, 30, 0), line(3, 5, 0), line(2, 1, 0), line(4, 2, 0)]).toEqual(['+19 за месяц', '−3 за месяц', '+3 за 5 дней', '+2 за день', '+4 за 2 дня']);
    expect([line(0, 30, 21), line(0, 30, 75), line(0, 25, 2), line(0, 30, 1, {}, at(9)), line(0, 3, 0), line(0, 25, 21, { trials: [{ at: at(1) }] as HeroView['trials'] })]).toEqual(['не проверяли 3 недели', 'не проверяли 2 месяца', 'без роста 3 недели', 'без роста 9 дней', 'проверен сегодня', 'без роста 3 недели']);
    expect(growthText({ growth: { sum: 0, days: 1, grewAt: null }, assessedAt: null, runs: [], trials: [], path: [] }, now)).toBeNull();
  });
});

describe('пути и команды в подсказках', () => {
  it('домашняя папка — «~», в начале пути и внутри текста; имя пользователя не видно', () => {
    expect(tilde('/Users/anna/Projects/app')).toBe('~/Projects/app');
    expect(tilde('/Users/anna')).toBe('~');
    expect(tilde('/opt/Users/anna/x')).toBe('/opt/Users/anna/x');
    expect(homeless('Была здесь: /Users/anna/Projects/нет такой')).toBe('Была здесь: ~/Projects/нет такой');
    expect(homeless('Папка /Users/anna и /Users/bob/x')).toBe('Папка ~ и ~/x');
  });
  it('копируется целая команда, а имя программы командой не считается', () => {
    const commands = (t: string): string[] => commandParts(t).filter((_, i) => i % 2 === 1);
    expect(commands('Обновите его: claude update')).toEqual(['claude update']);
    expect(commands('Откройте терминал, запустите claude и войдите командой /login')).toEqual(['claude', '/login']);
    expect(commands('Установите Claude Code и войдите в него командой claude в терминале')).toEqual(['claude']);
    expect(commands('Программа claude найдена, но не запускается')).toEqual([]);
    expect(commands('Установите gh (brew install gh) и войдите: gh auth login')).toEqual(['brew install gh', 'gh auth login']);
  });
});

describe('агенты', () => {
  const at = (command: string, args: string[] = []) => ({ command, args });
  const sh = (line: string): string[] => execFileSync('/bin/sh', ['-c', `for a in ${line.split(' -- ')[1]}; do printf '%s\\n' "$a"; done`], { encoding: 'utf8' }).trimEnd().split('\n');
  it('конфиг разбирается, а команда доходит до терминала целой', () => {
    for (const c of [at('/Applications/ProductRPG.app/Contents/MacOS/productrpg-mcp'), at("/Users/x/Мои программы/it's \"$HOME\" `id`.app/mcp", ['--socket', '/a b/mcp.sock'])]) {
      expect(JSON.parse(configFor('any', c))).toEqual({ mcpServers: { productrpg: c } });
      expect(JSON.parse(configFor('vscode', c))).toEqual({ servers: { productrpg: { type: 'stdio', ...c } } });
      for (const k of ['claude', 'codex'] as const) expect(sh(configFor(k, c))).toEqual([c.command, ...c.args]);
    }
    expect(configFor('codex', at('/A/mcp'))).toBe('codex mcp add productrpg -- /A/mcp');
    expect(configFor('claude', at('/A/mcp'))).toBe('claude mcp add --scope user productrpg -- /A/mcp');
    expect(CLIENTS).toEqual(['any', 'claude', 'codex', 'vscode']);
  });
  it('последнее обращение и состояние раздела', () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const ago = (min: number): string => lastText({ who: 'Codex', at: new Date(now - min * 60_000).toISOString() }, now);
    expect([0, -5, 1, 2, 59, 60, 300].map(ago)).toEqual(['Codex, только что', 'Codex, только что', 'Codex, 1 минуту назад', 'Codex, 2 минуты назад', 'Codex, 59 минут назад', 'Codex, 1 час назад', 'Codex, 5 часов назад']);
    expect(lastText({ who: 'Codex', at: '2026-12-20T12:00:00Z' }, now)).toBe('Codex, 20 декабря');
    expect(lastText(null)).toBe('Пока никто не обращался');
    const did = (what: 'take' | 'submit'): string => lastText({ who: 'Codex', at: new Date(now).toISOString(), did: { what, title: 'Спросить перед удалением', hero: 'Диктофон' } }, now);
    expect([did('take'), did('submit')]).toEqual(['Codex, только что: взял «Спросить перед удалением» у героя «Диктофон»', 'Codex, только что: сдал «Спросить перед удалением» у героя «Диктофон»']);
    const note = (agents: boolean, problem: string | null, command: Parameters<typeof agentsNote>[1]) => agentsNote({ settings: { agents } as AppState['settings'], agents: { on: true, problem, last: null } }, command).text;
    expect([note(false, null, null), note(true, 'x', null), note(true, null, null), note(true, null, undefined), note(true, null, at('/a'))]).toEqual(['Выключено', 'Не открылся', 'Нужно внимание', 'Включено', 'Включено']);
  });
});

describe('можно ли пользоваться или отдать', () => {
  const said = (bad: Record<string, Verdict>, o: { stage?: Stage; type?: HeroType; ago?: number; quests?: number; flaws?: Record<string, Flaw[]> } = {}) => {
    const h = { type: o.type ?? 'app', stage: o.stage ?? 'me', off: [], quests: Array.from({ length: o.quests ?? 0 }, () => ({}) as QuestPlan), chats: null, unreleased: false, focus: null };
    const kit = kitFor(h);
    // Давно отвечена одна обязательная, остальные — сегодня.
    const at = (id: string): string => new Date(Date.now() - (id === 'Б3' ? o.ago ?? 0 : 0) * 86_400_000).toISOString();
    const answers = Object.fromEntries(kit.checks.map((c) => [c.id, { verdict: bad[c.id] ?? bad['*'] ?? 'yes', at: at(c.id), ...(o.flaws?.[c.id] ? { probe: { outcome: 'found', flaws: o.flaws[c.id] } } : {}) } as Answer]));
    const { tone, title, text, groups } = gateText({ ...h, answers }, gate(kit, answers));
    const s = ship(kit, { ...h, answers });
    // Обе вкладки говорят одно: «можно» только там, где совет выпускать.
    if (tone !== 'none') expect(tone === 'ok').toBe(s?.say === 'ship');
    return [tone, title, text, groups.map((x) => `${T.ready.groups[x.name]}: ${x.rows.map((c) => c.id).join(' ')}`).join('; ')];
  };
  const bad = (sure: boolean): Flaw => ({ what: 'Стирает', harm: true, file: 'a', line: 1, quote: 'x', ...(sure ? { recheck: { harm: true, why: 'Копии нет' } } : {}) });
  it('пока рано: ранения и критичное в любой проверке', () => {
    expect(said({ И8: 'no', Б3: 'no', Б4: 'almost', Н4: 'unknown' })).toEqual(['early', 'Спокойно пользоваться пока рано', 'Мешают 2 проверки, ещё 1 обязательная без ответа.', 'Исправить: И8 Б3; Узнать ответ: Н4']);
    expect(said({ Б5: 'no' }, { stage: 'circle' })).toEqual(['early', 'Отдавать своим пока рано', 'Мешает 1 проверка.', 'Исправить: Б5']);
    expect(said({ Н7: 'no' }, { stage: 'circle', flaws: { Н7: [bad(true), bad(true)] } })).toEqual(['early', 'Отдавать своим пока рано', 'Мешает 1 проверка.', 'Исправить: Н7']);
  });
  it('критичное не перепроверили или обязательное без ответа — неизвестно, а не «нет»', () => {
    expect(said({ Н7: 'no' }, { stage: 'circle', flaws: { Н7: [bad(false)] } })).toEqual(['unknown', 'Можно ли отдать своим, пока неизвестно', 'Не перепроверено: 1 критичное место.', 'Перепроверить: Н7']);
    expect(said({ Н4: 'unknown', Н6: 'unknown', Н10: 'unknown' }, { stage: 'circle' })).toEqual(['unknown', 'Можно ли отдать своим, пока неизвестно', 'Критичного не нашли, но 3 обязательные проверки без ответа.', 'Узнать ответ: Н4 Н6 Н10']);
  });
  it('число без ответа названо обязательными и рядом с неперепроверенным', () => {
    expect(said({ Н7: 'no', Н4: 'unknown', Н6: 'unknown' }, { stage: 'circle', flaws: { Н7: [bad(false)] } })[2]).toBe('Не перепроверено: 1 критичное место, ещё 2 обязательные без ответа.');
  });
  it('можно: число, день самого давнего ответа и задания; доказанное не до конца называем', () => {
    expect(said({})).toEqual(['ok', 'Можно спокойно пользоваться', 'Все обязательные проверки доказаны: 13.', '']);
    expect(said({ Б4: 'almost' }, { quests: 1 })).toEqual(['ok', 'Можно спокойно пользоваться', 'Критичного нет. Можно улучшить: 1 обязательная проверка.', 'Можно улучшить: Б4']);
    expect(said({}, { ago: 1, quests: 2 })[2]).toBe('Все обязательные проверки доказаны: 13. Проверяли вчера. Остальные задания поднимут уровень.');
    expect(said({}, { stage: 'all', quests: 2 }).slice(0, 3)).toEqual(['ok', 'Можно отдать всем', 'Все обязательные проверки доказаны: 18. Отдельных проверок для незнакомых людей среди них пока нет.']);
  });
  it('ни одна обязательная не подходит — так и говорим', () => {
    expect(said({ '*': 'na' }, { type: 'lib' })).toEqual(['none', 'Обязательных проверок здесь нет', 'Судите по уровню.', '']);
  });
  const row = (ids: string[], story?: string): FocusRow => ({ plan: { key: ids[0]!, checks: ids, title: '', why: 'Причина', wound: true, gains: [], ...(story ? { story } : {}) }, places: null, size: 1, marks: [] });
  const focus = (top: FocusRow[], critical: FocusRow[] = []) => ({ by: 'model' as const, of: 9, picked: top.length, left: top.length, top, critical, aside: [] });
  it('порядок как в «Заданиях», чего там нет — в конце', () => {
    const answers = Object.fromEntries(KIT.checks.map((c) => [c.id, { verdict: ['И8', 'Б3', 'Б5'].includes(c.id) ? 'no' : 'yes', at: new Date().toISOString() } as Answer]));
    const h = { type: 'app' as const, stage: 'all' as const, off: [], quests: [], chats: null, unreleased: false, answers };
    const order = (f: ReturnType<typeof focus> | null): string => gateText({ ...h, focus: f }, gate(KIT, answers)).groups[0]!.rows.map((c) => c.id).join(' ');
    expect(order(null)).toBe('И8 Б3 Б5');
    expect(order(focus([row(['Б5'])], [row(['Б3'])]))).toBe('Б5 Б3 И8');
  });
  it('строка: сценарий, иначе причина ответа; без ответа — сама проверка; у взятого пометка', () => {
    const c = KIT.get('И8')!;
    const line = (a: Partial<Answer> | null, more: { f?: FocusRow[]; task?: Partial<TaskView> } = {}, check = c) => gateLine({ type: 'app', stage: 'all', off: [], answers: a ? { [check.id]: { judge: { by: 'claude' }, ...a } as Answer } : {}, focus: more.f ? focus(more.f) : null, tasks: more.task ? [{ plan: { checks: [check.id] }, ...more.task } as TaskView] : [] }, check);
    const no = { verdict: 'no' as const, why: 'Нашлось исключение: очередь.' };
    expect(line(no, { f: [row(['И8'], 'Вы закрыли программу, и очередь пропала.')] })).toEqual({ title: c.todo, text: 'Вы закрыли программу, и очередь пропала.', tag: null });
    expect(line(no).text).toBe(no.why);
    // В списке «Заданий» проверки нет (ждёт человека или место назвала другая), а сценарий есть.
    const story = 'Вы убрали проект, и записи пропали.';
    expect(line({ ...no, probe: { outcome: 'found', was: 'yes', places: [], flaws: [{ ...bad(true), grade: { way: 'work', cost: 'loss', story, v: 1 } }] } }).text).toBe(story);
    // Сценарий связки может быть о соседней проверке.
    expect(line(no, { f: [row(['Б2', 'И8'], 'О другом.')] }).text).toBe(no.why);
    expect(line({ verdict: 'unknown', why: 'Чаты не читали.' }, { f: [row(['И8'], 'Старый сценарий.')] })).toEqual({ title: c.title, text: 'Чаты не читали.', tag: null });
    expect(line(null).text).toBe('Об этом ещё не спрашивали.');
    const tag = (task: Partial<TaskView>): string | null => line(no, { task }).tag;
    expect([tag({ state: 'sent' }), tag({ state: 'checking' }), tag({ state: 'checking', queued: 2 }), tag({ state: 'failed' }), tag({ state: 'done' }), tag({ state: 'open' })]).toEqual(['в работе', 'проверяем', 'ждёт проверки', 'не засчитано', null, null]);
  });
});

describe('насколько можно верить уровням', () => {
  const now = Date.now();
  const kit = kitFor({ type: 'app', stage: 'all', off: [] });
  const asked = kit.checks.filter((c) => c.by !== 'owner' && c.by !== 'trial' && kit.assessed.includes(c.stat));
  const view = (verdict: (id: string) => Verdict | null, more: object = {}) => {
    const answers = Object.fromEntries(kit.checks.flatMap((c) => { const v = verdict(c.id); return v ? [[c.id, { id: c.id, verdict: v, why: '', evidence: [], judge: { by: 'model' }, at: new Date(now).toISOString(), checkVersion: c.version } as unknown as Answer]] : []; }));
    return { type: 'app', stage: 'all', off: [], answers, level: heroLevel(kit, answers), grade: 'fair', left: null, stale: false, assessedAt: new Date(now - 45 * 86_400_000).toISOString(), sourceViews: [], ...more } as unknown as Parameters<typeof doubtOf>[0];
  };
  it('всё спрошено — строки нет; часть нет — сколько без ответа и сколько не спрашивали', () => {
    expect(doubtOf(view(() => 'yes'), true, now)).toBeNull();
    const skipped = asked.filter((c) => c.stat === 'sec').slice(0, 2).map((c) => c.id);
    const d = doubtOf(view((id) => (skipped.includes(id) ? null : 'yes')), true, now)!;
    expect([d.blank, d.text, d.ask]).toEqual([2, 'О них ещё не спрашивали.', { stats: ['sec'], missing: true }]);
  });
  it('на всё, что спросили, ответ «неизвестно»: строка и кнопка на месте', () => {
    const h = view((id) => (kit.of('sec').some((c) => c.id === id) ? 'unknown' : null), { grade: 'few' });
    expect(readiness({ type: 'app', off: [], answers: h.answers })).toEqual([]);
    const d = doubtOf(h, true, now)!;
    expect(d.blank).toBe(h.level.unknown);
    expect(d.blank).toBeGreaterThan(0);
    expect(d.ask!.stats.length).toBeGreaterThan(0);
  });
  it('число то же, что на «Заданиях»', () => {
    const h = view((id) => (id < 'Н' ? 'yes' : null));
    expect(doubtOf(h, true, now)!.blank).toBe(readiness({ type: 'app', off: [], answers: h.answers }).find((r) => r.stage === 'all')!.unknown.length);
  });
  it('идёт или брошена оценка — о пробелах молчим; потускнел и отстала папка — без кнопки', () => {
    const h = view(() => null, { grade: 'few' });
    expect(doubtOf(h, false, now)).toBeNull();
    expect(doubtOf({ ...h, left: { stats: [] } } as unknown as typeof h, true, now)).toBeNull();
    const old = doubtOf(view(() => 'yes', { stale: true, sourceViews: [{ behind: 3 }] }), true, now)!;
    expect([old.blank, old.ask]).toEqual([0, null]);
    expect(old.text).toMatch(/^Герой потускнел: с последней проверки прошло 45 дн\., .+ На GitHub есть более новый код/);
  });
  it('«об одиннадцати», остальные — «о»', () => {
    expect([1, 2, 11, 21].map((n) => T.hero.unasked(n, 40))).toEqual(['Об одной из них ещё не спрашивали.', 'О 2 из них ещё не спрашивали.', 'Об 11 из них ещё не спрашивали.', 'О 21 из них ещё не спрашивали.']);
  });
  it('одинокая точка при малых данных: без числа, и смену уровня не называем началом', () => {
    const at = new Date(now).toISOString();
    expect([lone({ at, from: null, to: 40 }, true, now), lone({ at, from: 40, to: 45 }, true, now), lone({ at, from: null, to: 40 }, false, now), lone({ at, from: 40, to: 45 }, false, now)]).toEqual(['Путь начался сегодня', 'Уровень сменился сегодня', 'Путь начался сегодня с 40', 'Уровень 45 с сегодня']);
  });
});
