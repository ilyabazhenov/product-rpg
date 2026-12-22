import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEngine, type Engine } from '../src/app/engine.ts';
import type { Attack, Effort, Hero, HeroView, Quest, TaskView, Trial } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { QUEST_MARK } from '../src/core/quest.ts';
import type { Answer, Verdict } from '../src/core/types.ts';
import { createPrograms } from '../src/platform/programs.ts';
import type { Reply, Runner } from '../src/runners/types.ts';
import { GithubError, type Github } from '../src/sources/github.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

const KIT = kitOf('app');

const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
const none = { file: null, line: null, quote: null, commit: null, command: null, output: null, date: null, url: null, where: null };

/** Подставной исполнитель: `bad` — что не выполнено, остальное доказано. `hold` держит ответ. */
interface Fake extends Runner { bad: Set<string>; hold: Promise<void> | null }
function fake(...bad: string[]): Fake {
  const f: Fake = {
    id: 'claude', bad: new Set(bad), hold: null,
    status: async () => ({ id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true }),
    async ask(a): Promise<Reply> {
      if (f.hold) await Promise.race([f.hold, new Promise((r) => a.signal?.addEventListener('abort', r))]);
      const run = /Номер оценки: (\w+)/.exec(a.prompt)![1]!;
      const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
      const json = a.prompt.includes('Попробуй опровергнуть')
        ? { run, checks: ids.map((id) => ({ id, outcome: 'не нашёл', places: [{ file: 'src/a.ts', what: 'код' }], flaws: [], fixed: [], why: 'Просмотрел' })) }
        : { run, summary: 'Коротко', unreleased: null, answers: ids.map((id) => (f.bad.has(id) ? { id, verdict: 'нет', why: `Нет ${id}`, exceptions: [], evidence: [{ ...none, kind: 'searched', where: ['src'] }] } : { id, verdict: 'да', why: `Есть ${id}`, exceptions: [], evidence: [{ ...none, kind: 'quote', file: 'src/a.ts', line: 1, quote: 'export const a' }] })) };
      return { json, model: 'claude-opus-5-5', ms: 5, usage: { input: 1, output: 1, usd: 0, turns: 1, cached: 0 } };
    },
  };
  return f;
}
const noGithub: Github = {
  status: async () => ({ state: 'missing', login: null }), read: async () => { throw new GithubError('noGh', 'нет gh'); }, repos: async () => [],
  repo: async () => { throw new GithubError('noGh', 'нет gh'); }, fetch: async () => { throw new GithubError('noGh', 'нет gh'); }, download: async () => undefined,
};

const open: Engine[] = [];
afterEach(async () => { for (const e of open.splice(0)) await e.close(); });
type Test = Engine & { dir: string; view(id: string): Promise<HeroView>; task(id: string, quest: string): Promise<TaskView | undefined>; tasks(id: string): Promise<string[]>; file(id: string): string };
async function engine(runner: Runner = fake(), dir = tmp(), github = noGithub): Promise<Test> {
  const e = await createEngine({ dataDir: dir, programs: createPrograms(), onState: () => undefined, runners: { claude: runner }, github });
  open.push(e);
  await e.api.saveSettings({ net: github !== noGithub });
  const view = async (id: string): Promise<HeroView> => (await e.api.state()).heroes.find((h) => h.id === id)!;
  return { ...e, dir, view, task: async (id, quest) => (await view(id)).tasks.find((q) => q.id === quest), tasks: async (id) => (await view(id)).tasks.map((q) => `${q.plan.key} ${q.state}`), file: (id) => readFileSync(join(dir, 'heroes', `${id}.json`), 'utf8') };
}
const answer = (id: string, verdict: Verdict = 'no'): Answer => ({ id, verdict, why: `Нет ${id}`, evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: new Date().toISOString(), checkVersion: KIT.get(id)!.version });
const hero = (id: string, path: string, more: Partial<Hero> = {}): Hero => ({
  version: 1, id: `hero-${id}`, name: id, about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: `src-${id}`, kind: 'folder', path, remote: null }], createdAt: '2026-12-01T10:00:00.000Z', summaries: {}, unreleased: false, assessedAt: '2026-12-02T10:00:00.000Z',
  answers: Object.fromEntries(['И8', 'И2', 'И3'].map((c) => [c, answer(c)])), assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: ['claude'], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null, ...more,
});
const seed = (dir: string, h: Hero | (Omit<Hero, 'tasks'> & { quest: unknown; tasks?: unknown })): void => put(dir, { [`heroes/${h.id}.json`]: JSON.stringify(h) });
/** Приложение с одним героем, у которого не выполнены три проверки. */
async function one(more: Partial<Hero> = {}, runner: Runner = fake('И8', 'И2', 'И3'), github = noGithub): Promise<{ e: Test; id: string; d: string }> {
  const [dir, d] = [tmp(), repo({ 'src/a.ts': 'export const a = 1;\n' })];
  seed(dir, hero('one', d, more));
  return { e: await engine(runner, dir, github), id: 'hero-one', d };
}
const quest = (key: string, state: Quest['state'], more: Partial<Quest> = {}): Quest => ({ id: `q-${key}-${state}`, plan: { key, checks: [key], title: `Задание ${key}`, why: 'Почему', wound: false, gains: [] }, text: `Текст ${key}`, state, openedAt: state === 'open' ? null : '2026-12-03T10:00:00.000Z', base: {}, ...more });
const said = (p: Promise<unknown>): Promise<string> => p.then(() => 'вышло', (x: Error) => x.message);
const GONE = 'Этого задания уже нет';

describe('читать — не значит взять', () => {
  it('открыли три подряд при засчитанном: файл прежний, засчитанное на месте, номер у каждого свой и не меняется', async () => {
    const { e, id } = await one({ tasks: [quest('И7', 'done')] });
    await e.idle();
    const was = e.file(id);
    const ids = [await e.api.showQuest(id, 'И8'), await e.api.showQuest(id, 'И2'), await e.api.showQuest(id, 'И3')];
    expect(new Set(ids).size).toBe(3);
    expect(await e.api.showQuest(id, 'И8')).toBe(ids[0]);
    await e.idle();
    expect(e.file(id)).toBe(was);
    expect(await e.tasks(id)).toEqual(['И7 done', 'И2 open', 'И3 open', 'И8 open']);
    // Просто открытое живёт до закрытия программы.
    await e.close();
    expect(await (await engine(fake(), e.dir)).tasks(id)).toEqual(['И7 done']);
  });
  it('нетронутое после оценки собирается заново, правленое и взятое — нет; метка есть в обоих текстах', async () => {
    const { e, id } = await one();
    const [a, b] = [await e.api.showQuest(id, 'И8'), await e.api.showQuest(id, 'И2')];
    await e.api.editQuest(id, b, 'Мой текст');
    await e.api.dispute(id, 'И8', 'almost', 'Почти готово');
    expect((await e.task(id, a))!.text).toContain('Нет И8');
    expect(await e.api.showQuest(id, 'И8')).toBe(a);
    expect((await e.task(id, a))!.text).toContain('Почти готово');
    expect(await e.api.showQuest(id, 'И2')).toBe(b);
    expect(await e.task(id, b)).toMatchObject({ text: 'Мой текст', state: 'open', edited: true });
    for (const q of [a, b]) expect(await e.api.copyQuest(id, q)).toContain(QUEST_MARK);
    await e.api.editQuest(id, b, 'Стёр метку');
    expect(await e.api.copyQuest(id, b)).toContain(QUEST_MARK);
    expect(decodeURIComponent(await e.api.startQuest(id, a))).toContain(QUEST_MARK);
  });
  it('в работу уходит то, что прочитали, даже если ответ с тех пор сменился', async () => {
    const { e, id } = await one();
    const q = await e.api.showQuest(id, 'И8');
    const { text } = (await e.task(id, q))!;
    await e.api.dispute(id, 'И8', 'almost', 'Другая причина');
    expect(await e.api.copyQuest(id, q)).toBe(text);
  });
  it('новое задание сменяет засчитанные: правка и старт — да, чтение — нет', async () => {
    const { e, id } = await one({ tasks: [quest('И7', 'done'), quest('И4', 'sent')] });
    const q = await e.api.showQuest(id, 'И8');
    expect(await e.tasks(id)).toEqual(['И7 done', 'И4 sent', 'И8 open']);
    await e.api.editQuest(id, q, 'Своё');
    expect(await e.tasks(id)).toEqual(['И4 sent', 'И8 open']);
  });
});

describe('несколько в работе', () => {
  it('у каждого своя точка отсчёта и свои изменения; засчитали одно — второе в работе', async () => {
    const f = fake('И8', 'И2', 'И3');
    const { e, id, d } = await one({}, f);
    const a = await e.api.showQuest(id, 'И8');
    await e.api.startQuest(id, a);
    commit(d, { 'src/b.ts': 'export const b = 1;\n' });
    const b = await e.api.showQuest(id, 'И2');
    await e.api.startQuest(id, b);
    await e.api.refreshHeroes();
    expect([(await e.task(id, a))!.works.length, (await e.task(id, b))!.works.length]).toEqual([1, 0]);
    f.bad.delete('И8');
    await e.api.checkQuest(id, a, d, BY, false);
    expect((await e.api.state()).jobs[0]).toMatchObject({ kind: 'recheck', quest: a });
    expect(await e.tasks(id)).toEqual(['И8 checking', 'И2 sent']);
    // Пока одно проверяют, другое можно открыть, начать и убрать, а проверять — нельзя.
    const c = await e.api.showQuest(id, 'И3');
    await e.api.startQuest(id, c);
    expect(await said(e.api.checkQuest(id, b, null, BY, false))).toContain('занят');
    expect(await said(e.api.dropQuest(id, a))).toContain('остановите');
    expect(await said(e.api.startQuest(id, a))).toContain('Дождитесь');
    await e.idle();
    expect(await e.tasks(id)).toEqual(['И8 done', 'И2 sent', 'И3 sent']);
    const v = await e.view(id);
    const done = (await e.task(id, a))!;
    expect(v.path.find((s) => s.run === done.run)).toMatchObject({ note: 'Задание', title: done.plan.title });
  });
  it('несколько заданий и мест: место называет человек', async () => {
    const { e, id, d } = await one();
    const [a, b] = [await e.api.showQuest(id, 'И8'), await e.api.showQuest(id, 'И2')];
    await e.api.startQuest(id, a);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(d, { 'src/b.ts': '1' });
    put(w, { 'src/c.ts': '1' });
    await e.api.refreshHeroes();
    expect((await e.task(id, a))!.works).toHaveLength(2);
    await e.api.startQuest(id, b);
    expect(await said(e.api.checkQuest(id, a, null, BY, false))).toContain('Выберите, где сделано это');
    expect((await e.api.state()).jobs).toEqual([]);
    await e.api.checkQuest(id, a, w, BY, false);
    await e.idle();
    // Одно задание — выбирать не из чего: берём папку героя.
    await e.api.dropQuest(id, b);
    expect(await said(e.api.checkQuest(id, a, null, BY, false))).toBe('вышло');
    await e.idle();
  });
  it('мест ещё не видели, а их оказалось два — проверка останавливается и просит выбрать', async () => {
    const { e, id, d } = await one();
    const [a, b] = [await e.api.showQuest(id, 'И8'), await e.api.showQuest(id, 'И2')];
    await e.api.startQuest(id, a);
    await e.api.startQuest(id, b);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(d, { 'src/b.ts': '1' });
    put(w, { 'src/c.ts': '1' });
    await e.api.checkQuest(id, a, null, BY, false);
    await e.idle();
    expect(await e.task(id, a)).toMatchObject({ state: 'sent', reason: expect.stringContaining('Выберите, где сделано это') as string });
  });
  it('прирост у взятого — по нынешним ответам, а не с дня, когда его открыли', async () => {
    const { e, id } = await one();
    const a = await e.api.showQuest(id, 'И8');
    await e.api.startQuest(id, a);
    const was = (await e.task(id, a))!.plan.gains[0]!;
    await e.api.dispute(id, 'И2', 'yes', 'Есть');
    const v = await e.view(id);
    expect(v.tasks[0]!.plan.gains[0]!.from).toBe(v.level.stats.ui.level);
    expect(v.tasks[0]!.plan.gains[0]!.from).toBeGreaterThan(was.from);
  });
  it('GitHub при трёх заданиях спрашиваем столько же раз, сколько при одном', async () => {
    const count = async (n: number): Promise<number> => {
      let asked = 0;
      const hub: Github = { ...noGithub, read: async (p) => { if (p.includes('/pulls')) asked += 1; return []; } };
      const dir = tmp();
      seed(dir, hero('one', repo(), { sources: [{ id: 'src-one', kind: 'folder', path: repo(), remote: `me/n${n}` }], tasks: ['И8', 'И2', 'И3'].slice(0, n).map((k) => quest(k, 'sent')) }));
      const e = await engine(fake(), dir, hub);
      await e.api.refreshHeroes();
      asked = 0;
      await e.api.refreshHeroes();
      return asked;
    };
    expect([await count(1), await count(3), await count(0)]).toEqual([1, 1, 0]);
  });
  it('убрали два — возвращается именно то, что просили; такое же уже взяли — отказ', async () => {
    const { e, id } = await one();
    const [a, b] = [await e.api.showQuest(id, 'И8'), await e.api.showQuest(id, 'И2')];
    await e.api.editQuest(id, a, 'Первое');
    await e.api.startQuest(id, a);
    await e.api.editQuest(id, b, 'Черновик');
    await e.api.dropQuest(id, a);
    await e.api.dropQuest(id, b);
    expect(await e.tasks(id)).toEqual([]);
    await e.api.bringBackQuest(id, a);
    expect(await e.task(id, a)).toMatchObject({ state: 'sent', text: expect.stringContaining('Первое') as string });
    expect(await said(e.api.bringBackQuest(id, a))).toBe('Вернуть нечего');
    // Убранный черновик собирается заново, а вернуть его после старта такого же нельзя.
    const c = await e.api.showQuest(id, 'И2');
    expect((await e.task(id, c))!.text).toContain('Нет И2');
    await e.api.startQuest(id, c);
    expect(await said(e.api.bringBackQuest(id, b))).toContain('уже есть');
    expect(await e.tasks(id)).toEqual(['И8 sent', 'И2 sent']);
  });
  it('чужой и неизвестный номер — ошибка, у другого героя ничего не меняется', async () => {
    const { e, id } = await one();
    const other = await e.api.addHero({ name: 'Другой', about: '', type: 'app', stage: 'all', beast: 'fox', hue: 'red', sources: [{ id: 'x', kind: 'folder', path: repo(), remote: null }] });
    const q = await e.api.showQuest(id, 'И8');
    await e.api.startQuest(id, q);
    for (const [h, n] of [[other, q], [id, 'q-нет']] as const) {
      for (const ask of [() => e.api.editQuest(h, n, 'x'), () => e.api.startQuest(h, n), () => e.api.copyQuest(h, n), () => e.api.dropQuest(h, n), () => e.api.checkQuest(h, n, null, BY, true)]) expect(await said(ask())).toBe(GONE);
      expect(await said(e.api.bringBackQuest(h, n))).toBe('Вернуть нечего');
    }
    await e.api.dropQuest(id, q);
    expect(await said(e.api.bringBackQuest(other, q))).toBe('Вернуть нечего');
  });
});

describe('пока задание начинается', () => {
  it('открыли другое, поправили, начали второй раз — в работе оно одно и с последней правкой', async () => {
    const { e, id } = await one();
    const a = await e.api.showQuest(id, 'И8');
    const [first, , second] = await Promise.all([e.api.startQuest(id, a), e.api.showQuest(id, 'И2'), e.api.copyQuest(id, a), e.api.editQuest(id, a, 'Дописал')]);
    expect(decodeURIComponent(first)).toContain('Дописал');
    expect(second).toContain('Дописал');
    expect(await e.tasks(id)).toEqual(['И8 sent', 'И2 open']);
  });
  it('открыли его же заново — уходит прочитанное', async () => {
    const { e, id } = await one();
    const a = await e.api.showQuest(id, 'И8');
    const job = e.api.copyQuest(id, a);
    await e.api.dispute(id, 'И8', 'almost', 'Новая причина');
    expect(await e.api.showQuest(id, 'И8')).toBe(a);
    expect(await job).not.toContain('Новая причина');
    expect(await e.tasks(id)).toEqual(['И8 sent']);
  });
  it('убрали — не возвращается', async () => {
    const { e, id } = await one();
    for (const edited of [false, true]) {
      const a = await e.api.showQuest(id, 'И8');
      if (edited) await e.api.editQuest(id, a, 'Своё');
      const job = said(e.api.startQuest(id, a));
      await e.api.dropQuest(id, a);
      expect([await job, await e.tasks(id)]).toEqual([GONE, []]);
    }
  });
  it('отправили на проверку — проверка идёт дальше', async () => {
    const { e, id, d } = await one();
    const a = await e.api.showQuest(id, 'И8');
    await e.api.startQuest(id, a);
    const { openedAt } = (await e.task(id, a))!;
    const again = e.api.startQuest(id, a);
    await e.api.checkQuest(id, a, null, BY, false);
    expect(await again).toMatch(/^claude:/);
    expect((await e.task(id, a))!.openedAt).toBe(openedAt);
    await e.idle();
    expect(await e.task(id, a)).toMatchObject({ state: 'failed', reason: 'Нет И8' });
    expect(existsSync(d)).toBe(true);
  });
  it('запоздалый обход не возвращает места убранного и начатого заново', async () => {
    const { e, id, d } = await one();
    const [a, b] = [await e.api.showQuest(id, 'И8'), await e.api.showQuest(id, 'И2')];
    await e.api.startQuest(id, a);
    await e.api.startQuest(id, b);
    put(d, { 'src/b.ts': '1' });
    const walk = e.api.refreshHeroes();
    await e.api.dropQuest(id, b);
    await e.api.startQuest(id, a);
    await walk;
    expect((await e.task(id, a))!.works).toEqual([]);
    await e.api.bringBackQuest(id, b);
    expect((await e.task(id, b))!.works).toEqual([]);
  });
});

describe('файл героя', () => {
  /** Герой в прежнем виде: одно задание в `quest`. */
  const old = async (q: unknown, tasks?: unknown): Promise<string[]> => {
    const dir = tmp();
    const { tasks: _, ...rest } = hero('one', repo());
    seed(dir, { ...rest, quest: q, ...(tasks === undefined ? {} : { tasks }) });
    const e = await engine(fake(), dir);
    expect((await e.api.state()).problems).toEqual([]);
    return e.tasks('hero-one');
  };
  it('прежнее задание переносится в любом состоянии, нетронутое — нет', async () => {
    for (const [q, want] of [[null, []], [quest('И8', 'open'), []], [quest('И8', 'open', { edited: true }), ['И8 open']], [quest('И8', 'sent'), ['И8 sent']], [quest('И8', 'checking'), ['И8 sent']], [quest('И8', 'failed'), ['И8 failed']], [quest('И8', 'done'), ['И8 done']]] as const) expect(await old(q)).toEqual(want);
  });
  it('вместе с новыми: другое добавляется, такое же — нет, но взятое заново важнее засчитанного', async () => {
    expect(await old(quest('И8', 'sent'), [quest('И2', 'sent')])).toEqual(['И2 sent', 'И8 sent']);
    expect(await old(quest('И8', 'sent'), [quest('И8', 'failed')])).toEqual(['И8 failed']);
    expect(await old(quest('И8', 'sent'), [quest('И8', 'done')])).toEqual(['И8 sent']);
  });
  it('негодная запись выпадает одна, герой остаётся', async () => {
    const good = quest('И2', 'sent');
    for (const bad of [null, 1, {}, { ...good, id: 5 }, { ...good, id: 'x', state: 'новое' }, { ...good, id: 'x', plan: { ...good.plan, checks: [] } }, { ...good, id: 'x', plan: { ...good.plan, gains: [null] } }, { ...good, id: 'x', base: null }, { ...good, id: 'x', lesson: {} }]) expect(await old(null, [bad, good])).toEqual(['И2 sent']);
    for (const bad of ['строка', {}, 7]) expect(await old(null, bad)).toEqual([]);
  });
  it('перенесли, убрали, перезапустили — не вернулось', async () => {
    const dir = tmp();
    const { tasks: _, ...rest } = hero('one', repo());
    seed(dir, { ...rest, quest: quest('И8', 'sent') });
    const e = await engine(fake(), dir);
    await e.api.dropQuest('hero-one', 'q-И8-sent');
    await e.close();
    expect(JSON.parse(e.file('hero-one'))).not.toHaveProperty('quest');
    expect(await (await engine(fake(), dir)).tasks('hero-one')).toEqual([]);
  });
  it('героя удалили во время проверки и вернули — задание можно проверить снова', async () => {
    const f = fake('И8');
    const { e, id } = await one({ tasks: [quest('И8', 'sent')] }, f);
    let go = (): void => undefined;
    f.hold = new Promise((r) => { go = r; });
    await e.api.checkQuest(id, 'q-И8-sent', null, BY, false);
    await e.api.updateHero(id, { about: 'Сохранили посреди проверки' });
    expect((JSON.parse(e.file(id)) as Hero).tasks[0]!.state).toBe('checking');
    await e.api.removeHero(id);
    go();
    f.hold = null;
    await e.api.restoreHero(id);
    expect(await e.task(id, 'q-И8-sent')).toMatchObject({ state: 'sent', reason: 'Проверку прервали: героя удалили' });
    await e.api.checkQuest(id, 'q-И8-sent', null, BY, false);
    await e.idle();
    expect(await e.tasks(id)).toEqual(['И8 failed']);
  });
  it('проверок стало меньше, и задания стали одинаковыми — остаётся то, где сделано больше', async () => {
    const both = (key: string, state: Quest['state'], more: Partial<Quest> = {}): Quest => { const q = quest('И8', state, { id: `q-${key}`, ...more }); return { ...q, plan: { ...q.plan, key: `И8+${key}`, checks: ['И8', key] } }; };
    const { e, id } = await one({ tasks: [both('И901', 'open', { edited: true }), both('И902', 'sent'), both('И903', 'done')] });
    expect((await e.view(id)).tasks.map((q) => [q.id, q.plan.key])).toEqual([['q-И902', 'И8']]);
  });
});

describe('урок, атака и ваш ответ', () => {
  it('ваш ответ закрывает и урок, и обычное задание, возврат открывает оба', async () => {
    const lesson = quest('И8', 'failed', { id: 'q-lesson', reason: 'Нет', lesson: { teacher: 'hero-two', check: 'И8' } });
    const { e, id } = await one({ tasks: [quest('И8', 'failed', { reason: 'Нет' }), lesson, quest('И2', 'failed', { reason: 'Нет' })] });
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть');
    expect(await e.tasks(id)).toEqual(['И8 done', 'И8 done', 'И2 failed']);
    const v = await e.view(id);
    expect(v.tasks.slice(0, 2).map((q) => [q.byUser, q.saidAt])).toEqual([[true, v.path.at(-1)!.at], [true, v.path.at(-1)!.at]]);
    await e.api.undispute(id, 'И8');
    expect(await e.tasks(id)).toEqual(['И8 failed', 'И8 failed', 'И2 failed']);
    expect((await e.view(id)).tasks.every((q) => q.byUser === undefined && q.saidAt === undefined)).toBe(true);
  });
  it('пробитых атак две: строка ведёт к той, что ещё не в работе, и пропадает, когда таких нет', async () => {
    const attack = (n: number): Attack => ({ id: `t-${n}`, title: `Удар ${n}`, file: 'src/a.ts', before: 'a', after: 'b', outcome: 'missed', by: null });
    const trial: Trial = { id: 't', at: '2026-12-03T10:00:00.000Z', bet: 5, command: 'npm test', attacks: [attack(1), attack(2)], tests: 1, flaky: [], broken: [], ms: 1, oneRunMs: 1, by: null, spares: [] };
    const { e, id } = await one({ trials: [trial], answers: { К6: { ...answer('К6'), judge: { by: 'trial' } } } });
    const offered = async (): Promise<boolean> => (await e.view(id)).quests.some((q) => q.key === 'К6');
    const a = await e.api.showQuest(id, 'К6');
    expect(await e.task(id, a)).toMatchObject({ attackId: 't-1' });
    await e.api.startQuest(id, a);
    expect(await offered()).toBe(true);
    const b = await e.api.showQuest(id, 'К6');
    expect(await e.task(id, b)).toMatchObject({ attackId: 't-2' });
    // Черновик стоит своей строкой: общая к нему не ведёт.
    await e.api.editQuest(id, b, 'Своё');
    expect(await offered()).toBe(false);
    await e.api.startQuest(id, b);
    expect(await offered()).toBe(false);
    expect(await e.api.showAttack(id, 't-1')).toBe(a);
    expect(await e.tasks(id)).toEqual(['К6 sent', 'К6 sent']);
  });
  it('медленный урок не вытесняет то, что открыли после него', async () => {
    const { e, id } = await one();
    await e.close();
    const text = 'export const teach = 1;\n';
    const d = repo({ 'src/t.ts': text });
    seed(e.dir, hero('two', d, { mayTeach: true, answers: { И8: { ...answer('И8', 'yes'), evidence: [{ kind: 'quote', file: 'src/t.ts', line: 1, quote: 'export const teach', status: 'verified' }] } } }));
    const next = await engine(fake(), e.dir);
    const { key } = (await next.view(id)).lessons.find((l) => l.check === 'И8')!;
    const [l, q] = await Promise.all([next.api.showLesson(id, key), next.api.showQuest(id, 'И2')]);
    expect(await next.task(id, l)).toMatchObject({ lesson: { teacher: 'hero-two', check: 'И8' } });
    expect(await next.task(id, q)).toMatchObject({ plan: { key: 'И2' } });
    writeFileSync(join(d, 'src/t.ts'), text);
  });
});
