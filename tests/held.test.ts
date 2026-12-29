import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { socketPath } from '../src/app/agents.ts';
import type { Hero } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { NO_CHATS, UNPROVEN } from '../src/core/evidence.ts';
import { forOwner, forRelease } from '../src/core/held.ts';
import { ceiling, heroLevel } from '../src/core/levels.ts';
import { lessons } from '../src/core/mentor.ts';
import { quests } from '../src/core/quest.ts';
import type { Answer, Answers, Flaw, Verdict } from '../src/core/types.ts';
import { askedOf } from '../src/ui/lines.ts';
import type { Github } from '../src/sources/github.ts';
import { BY, clean, closeAll, engine, fake, no, noGithub, none, until, yes, type Say } from './appWorld.ts';
import { commit, put, repo, tmp } from './helpers.ts';
import { dropUsers, socketUser } from './socketUser.ts';

const KIT = kitOf('app');
const AT = '2026-12-20T10:00:00.000Z';
const WAIT = ['Р2', 'Р4', 'Р5', 'Р7', 'Р11'];
afterEach(async () => { dropUsers(); await closeAll(); });

const answer = (id: string, verdict: Verdict, more: Partial<Answer> = {}): Answer => ({ id, verdict, why: `Причина ${id}`, evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version, ...more });
const answers = (o: Record<string, Verdict>, rest?: Verdict): Answers => Object.fromEntries([...(rest ? KIT.checks.map((c) => [c.id, answer(c.id, rest)]) : []), ...Object.entries(o).map(([id, v]) => [id, answer(id, v)])]);
const hero = (d: string, more: Partial<Hero>): Partial<Hero> => ({
  version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }], createdAt: AT, assessedAt: AT, readers: ['claude'], unreleased: false,
  runs: [{ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['arm'], input: 0, output: 0, usd: null }], ...more,
});
async function world(more: Partial<Hero>, say: { first?: Say; hunt?: Say; github?: Github; net?: boolean } = {}) {
  const [dir, d] = [tmp(), repo({ 'src/sum.ts': 'export const sum = 1;\n', 'TODO.md': '# Дела\n- [ ] Запись пропадает при сбое диска\n' })];
  put(dir, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, agents: true, agentsSubmit: true }), 'heroes/hero-one.json': JSON.stringify(hero(d, more)) });
  const f = fake(say.first ?? yes, { hunt: say.hunt ?? clean });
  const e = await engine(f, dir, say.github);
  if (say.net) await e.api.saveSettings({ welcomed: true, net: true });
  return { d, dir, f, e, u: await socketUser(socketPath(dir), d), view: async () => (await e.api.state()).heroes[0]! };
}

describe('подтверждает владелец', () => {
  const blind = answer('Н10', 'unknown', { why: `Открытых ошибок не нашлось. ${NO_CHATS}` });
  it('чаты читать не разрешили, мест в коде нет: в заданиях проверки нет, агенту не выдаём и модель не зовём', async () => {
    for (const a of [blind, answer('Н10', 'no', { evidence: [{ kind: 'searched', where: ['src'], status: 'claimed' }] })]) {
      const w = await world({ answers: { Н10: a, И8: answer('И8', 'no') } });
      expect(await w.view()).toMatchObject({ owner: ['Н10'], quests: [{ key: 'И8' }] });
      const list = await w.u.tool('list_tasks');
      expect(list.text).toContain('Подтверждает человек, вам их делать не нужно: Н10');
      expect(list.text).not.toContain('Ключ: Н10');
      expect(await w.u.tool('take_task', { task: 'Н10' })).toMatchObject({ bad: true, text: expect.stringContaining('Это подтверждает человек') as string });
      expect(w.f.asks).toHaveLength(0);
      await closeAll(); dropUsers();
    }
  });
  it('взятое раньше и без мест — сдачу не тратим', async () => {
    const plan = { key: 'Н10', checks: ['Н10'], title: 'Исправить', why: '', wound: true, gains: [] };
    const w = await world({ answers: { Н10: blind }, tasks: [{ id: 'q-old', plan, text: 'Текст', state: 'failed', openedAt: AT, base: {}, agent: { name: 'x', runs: 2 } }] });
    commit(w.d, { 'src/b.ts': '1\n' });
    expect(await w.u.tool('submit_task', { task: 'q-old' })).toMatchObject({ bad: true, text: expect.stringContaining('сдавать работу не нужно') as string });
    expect((await w.u.tool('get_task', { task: 'q-old' })).text).not.toContain('сдайте');
    expect((await w.view()).tasks[0]!.agent!.runs).toBe(2);
    expect(w.f.asks).toHaveLength(0);
  });
  it('место в коде названо: выдали, исправили, приняли — а ответ «да» не стал, и дальше решает владелец', async () => {
    const quote = '- [ ] Запись пропадает при сбое диска';
    const w = await world({ answers: { Н10: answer('Н10', 'no', { evidence: [{ kind: 'quote', file: 'TODO.md', line: 2, quote, status: 'verified' }] }) } }, {
      hunt: () => ({ outcome: 'не нашёл', fixed: [{ n: 1, file: 'TODO.md', line: 2, quote: '- [x] Запись переживает сбой диска' }] }),
    });
    expect(await w.view()).toMatchObject({ owner: [], quests: [{ key: 'Н10' }] });
    const r = await w.u.tool('take_task', { task: 'Н10' });
    expect(r.text).toContain('Запись пропадает при сбое диска');
    const id = /Номер задания: (q-[\w-]+)/.exec(r.text)![1]!;
    commit(w.d, { 'TODO.md': '# Дела\n- [x] Запись переживает сбой диска\n' });
    expect((await w.u.tool('submit_task', { task: id })).bad).toBe(false);
    await w.e.idle();
    const v = await w.view();
    expect(v.tasks.find((q) => q.id === id)).toMatchObject({ state: 'done', reason: expect.stringContaining('Места из задания исправлены') as string });
    expect(v.answers['Н10']!.verdict).toBe('unknown');
    expect(v.owner).toEqual(['Н10']);
  });
  const plan = { key: 'Н10', checks: ['Н10'], title: 'Исправить', why: '', wound: true, gains: [] };
  const own = 'Открытых ошибок не нашлось; но записей чатов в снимке нет, жалобы проверить нечем.';
  const unsure: Say = (id) => ({ id, verdict: 'неизвестно', why: own, exceptions: [], evidence: [] });
  it('модель сама сказала «неизвестно» из-за чатов: места исправлены — принимаем, мест не было — ждём ответа владельца', async () => {
    const place = { what: 'Пропадает', harm: true, file: 'TODO.md', line: 2, quote: '- [ ] Запись пропадает при сбое диска' };
    const fixed: Say = () => ({ outcome: 'не нашёл', fixed: [{ n: 1, file: 'TODO.md', line: 2, quote: '- [x] Запись переживает сбой диска' }] });
    for (const places of [{ Н10: [place] }, {}] as Record<string, Flaw[]>[]) {
      const w = await world({ answers: { Н10: answer('Н10', 'no') }, tasks: [{ id: 'q-old', plan, text: 'Текст', state: 'sent', openedAt: AT, base: {}, places }] }, { first: unsure, hunt: fixed });
      commit(w.d, { 'TODO.md': '# Дела\n- [x] Запись переживает сбой диска\n' });
      await w.e.api.checkQuest('hero-one', 'q-old', null, BY, true);
      await w.e.idle();
      const v = await w.view();
      expect(v.answers['Н10']).toMatchObject({ verdict: 'unknown', why: `${own} ${NO_CHATS}` });
      expect(v.owner).toEqual(['Н10']);
      expect(v.tasks[0]!.state).toBe('Н10' in places ? 'done' : 'failed');
      if (!('Н10' in places)) {
        expect(askedOf(v, v.tasks[0]!)).toBe('Н10');
        await w.e.api.dispute('hero-one', 'Н10', 'yes', 'Проверено мной');
        expect((await w.view()).tasks[0]).toMatchObject({ state: 'done', byUser: true });
      }
      await closeAll(); dropUsers();
    }
  });
  it('оценили заново без чатов, код прежний: «неизвестно» известную ошибку не снимает', async () => {
    const quote = '- [ ] Запись пропадает при сбое диска';
    const found: Say = (id) => ({ ...no(id), evidence: [{ ...none, kind: 'quote', file: 'TODO.md', line: 2, quote }] });
    // Второе мнение — отдельный вопрос только о Н10: первый был обо всей характеристике.
    let asked = 0;
    const w = await world({ answers: {} }, { first: (id, n) => (id !== 'Н10' ? yes(id) : (asked += 1) === 2 ? unsure(id, n) : found(id, n)) });
    const assess = async () => { await w.e.api.assess('hero-one', ['arm'], BY, false); await w.e.idle(); return w.view(); };
    expect((await assess()).answers['Н10']!.verdict).toBe('no');
    const v = await assess();
    expect(asked).toBe(3);
    expect(v.answers['Н10']!.verdict).toBe('no');
    expect(v.owner).toEqual([]);
    expect(v.quests.map((q) => q.key)).toContain('Н10');
  });
  it('старый ответ без пометки узнаём при запуске; чаты разрешены или причина другая — не трогаем', async () => {
    const start = async (why: string, chats: boolean | null = null, more: Partial<Answer> = {}) => (await world({ chats, answers: { Н10: answer('Н10', 'unknown', { why, ...more }) }, tasks: [{ id: 'q-old', plan, text: 'Текст', state: 'failed', reason: why, openedAt: AT, base: {} }] })).view();
    const v = await start(own);
    expect(v.owner).toEqual(['Н10']);
    expect([v.answers['Н10']!.why, v.tasks[0]!.reason]).toEqual([`${own} ${NO_CHATS}`, `${own} ${NO_CHATS}`]);
    expect(askedOf(v, v.tasks[0]!)).toBe('Н10');
    for (const x of [await start(own, true), await start('Не успел начать: отвечать нечего.'), await start(`${UNPROVEN}: нет строки. Исполнитель утверждал: в чатах есть жалоба`), await start(own, null, { judge: { by: 'user' } }), await start(own, null, { evidence: [{ kind: 'record', file: 'productrpg-facts/chats/2026-12-01-a.md', line: 1, quote: 'жалоба', status: 'verified' }] })]) {
      expect(x.owner).toEqual([]);
      expect(x.answers['Н10']!.why).not.toContain(NO_CHATS);
    }
    const mine = await start('Проверено мной', null, { verdict: 'yes', judge: { by: 'user' }, before: answer('Н10', 'unknown', { why: own }) });
    expect(mine.answers['Н10']).toMatchObject({ verdict: 'yes', why: 'Проверено мной', before: { why: `${own} ${NO_CHATS}` } });
  });
  it('место осталось — не засчитано', async () => {
    const quote = '- [ ] Запись пропадает при сбое диска';
    const w = await world({ answers: { Н10: answer('Н10', 'no', { evidence: [{ kind: 'quote', file: 'TODO.md', line: 2, quote, status: 'verified' }] }) } }, {
      hunt: () => ({ outcome: 'нашёл', flaws: [{ what: 'Запись пропадает', harm: 'неопасно', file: 'TODO.md', line: 2, quote }] }),
    });
    const id = /Номер задания: (q-[\w-]+)/.exec((await w.u.tool('take_task', { task: 'Н10' })).text)![1]!;
    commit(w.d, { 'src/b.ts': '1\n' });
    await w.u.tool('submit_task', { task: id });
    await w.e.idle();
    const v = await w.view();
    expect(v.tasks.find((q) => q.id === id)!.state).toBe('failed');
    expect(v.answers['Н10']!.verdict).toBe('no');
  });
  it('взяли с ранением, а ответ стал «неизвестно»: пометка и причина — от нынешнего ответа, у засчитанного — как было', async () => {
    const plan = { key: 'Н10', checks: ['Н10'], title: 'Исправить', why: 'Прежняя причина', wound: true, gains: [] };
    const places = { Н10: [{ what: 'Пропадает', harm: true, file: 'TODO.md', line: 2, quote: '- [ ] Запись пропадает при сбое диска' }] };
    const tasks = [{ id: 'q-old', plan, text: 'Текст', state: 'sent' as const, openedAt: AT, base: {}, places }, { id: 'q-done', plan: { ...plan, key: 'И8', checks: ['И8'] }, text: 'Текст', state: 'done' as const, openedAt: AT, base: {} }];
    const w = await world({ answers: { Н10: blind, И8: answer('И8', 'yes') }, tasks });
    const text = (await w.u.tool('list_tasks')).text;
    expect(text).toContain('Ключ: Н10. Уже в работе');
    expect(text).not.toContain('Ранение');
    expect(text).not.toContain('Прежняя причина');
    expect(text).toContain('Открытых ошибок не нашлось');
    const v = await w.view();
    expect(v.tasks.map((q) => [q.plan.wound, q.plan.why])).toEqual([[false, blind.why], [true, 'Прежняя причина']]);
  });
  it('на проверку теперь отвечает владелец: агент видит прежнюю причину, а не слова из формы', async () => {
    const plan = { key: 'И8', checks: ['И8'], title: 'Исправить', why: 'Прежняя причина', wound: false, gains: [] };
    const w = await world({ answers: { И8: answer('И8', 'no', { why: 'Пользователей пятеро', judge: { by: 'owner' } }) }, tasks: [{ id: 'q-old', plan, text: 'Текст', state: 'sent', openedAt: AT, base: {} }] });
    expect((await w.u.tool('list_tasks')).text).not.toContain('пятеро');
  });
  it('чаты разрешены, ответил сам человек или нет ответа — владельцу ничего не отдаём', () => {
    expect(forOwner(KIT, { answers: { Н10: blind }, chats: true, unreleased: false })).toEqual([]);
    expect(forOwner(KIT, { answers: { Н10: { ...blind, verdict: 'yes', judge: { by: 'user' } } }, chats: null, unreleased: false })).toEqual([]);
    expect(forOwner(KIT, { answers: {}, chats: null, unreleased: false })).toEqual([]);
  });
});

describe('ждёт первого выпуска', () => {
  const list = answers({ ...Object.fromEntries(WAIT.map((id) => [id, 'no' as const])), Р8: 'no', П1: 'no' }, 'yes');
  const from = (more: object = {}) => ({ answers: list, chats: null, unreleased: true, release: { seen: false }, ...more });
  it('заданий и уроков нет, уровень прежний, потолок верен', () => {
    expect(forRelease(KIT, from())).toEqual(WAIT);
    expect(quests(KIT, list, new Set(WAIT)).map((q) => q.key).sort()).toEqual(['П1', 'Р8']);
    const [all, wait] = [KIT.checks.reduce((n, c) => n + c.weight, 0), WAIT.reduce((n, id) => n + KIT.get(id)!.weight, 0)];
    const top = ceiling(KIT, list, WAIT)!;
    expect(top).toBe(Math.round(((all - wait) * 100) / all));
    // «Не выполнено» в уровне остаётся: ниже потолка ровно на то, что ещё можно исправить.
    expect(heroLevel(KIT, list).level).toBeLessThan(top);
    expect(heroLevel(KIT, { ...list, ...answers({ Р8: 'yes', П1: 'yes' }) }).level).toBe(top);
    expect(ceiling(KIT, list, [])).toBeNull();
    const teacher = { id: 'b', type: 'app' as const, mayTeach: true, answers: { Р5: answer('Р5', 'yes', { evidence: [{ kind: 'record', file: 'a.md', line: 1, quote: 'x', status: 'verified' }] }) } };
    const pupil = { id: 'a', type: 'app' as const, stage: 'all' as const, off: [], answers: list };
    expect(lessons(pupil, [teacher])).toHaveLength(1);
    expect(lessons(pupil, [teacher], new Set(WAIT))).toEqual([]);
  });
  it('сомнение — обычное «нет»: выпуск есть, посмотреть не вышло, версия выходила, ответил человек', () => {
    expect(forRelease(KIT, from({ release: { seen: true } }))).toEqual([]);
    expect(forRelease(KIT, { answers: list, chats: null, unreleased: true })).toEqual([]);
    expect(forRelease(KIT, from({ unreleased: false }))).toEqual([]);
    expect(forRelease(KIT, from({ answers: { Р2: answer('Р2', 'no', { judge: { by: 'user' } }), Р4: answer('Р4', 'unknown') } }))).toEqual([]);
  });
  it('оценили невыпущенное — видно и человеку, и агенту; вышел выпуск — задания вернулись без новой оценки', async () => {
    let out: unknown[] = [];
    const github: Github = { ...noGithub, status: async () => ({ state: 'ready', login: 'me' }), repo: async (n: string) => ({ name: n, closed: true }) as never, read: async (p: string) => (p.includes('/releases') ? out : []) };
    const w = await world({ answers: {}, sources: [{ id: 'src-one', kind: 'folder', path: repo({ 'src/sum.ts': 'export const sum = 1;\n' }), remote: `me/held-${Date.now()}` }], githubReaders: ['claude'] }, { first: no, github, net: true });
    await w.e.api.assess('hero-one', ['rel'], BY, false);
    await w.e.idle();
    const v = await w.view();
    expect(v.unreleased).toBe(true);
    expect(v.waiting).toEqual(WAIT);
    expect(v.quests.flatMap((q) => q.checks).filter((id) => WAIT.includes(id))).toEqual([]);
    expect(v.ceiling).toBeGreaterThan(0);
    const file = JSON.parse(readFileSync(join(w.dir, 'heroes/hero-one.json'), 'utf8')) as Hero;
    expect(file.release).toMatchObject({ seen: false });
    expect(file.answers['Р2']!.verdict).toBe('no');
    out = [{ draft: false, tag_name: 'v1' }];
    await w.e.api.refreshHeroes();
    const now = await w.view();
    expect(now.waiting).toEqual([]);
    expect(now.quests.map((q) => q.key)).toEqual(expect.arrayContaining(WAIT));
    expect(now.level.level).toBe(v.level.level);
    expect(w.f.asks.length).toBeGreaterThan(0);
  });
  it('заглянуть в выпуски больше не выходит — прежнему «выпусков нет» не верим', async () => {
    let shut = false;
    const github: Github = { ...noGithub, status: async () => ({ state: 'ready', login: 'me' }), read: async () => { if (shut) throw new Error('закрыто'); return []; } };
    const w = await world({ answers: {}, sources: [{ id: 'src-one', kind: 'folder', path: repo({ 'src/sum.ts': 'export const sum = 1;\n' }), remote: `me/shut-${Date.now()}` }], githubReaders: ['claude'] }, { first: no, github, net: true });
    await w.e.api.assess('hero-one', ['rel'], BY, false);
    await w.e.idle();
    expect((await w.view()).waiting).toEqual(WAIT);
    shut = true;
    await w.e.api.assess('hero-one', ['arc'], BY, false);
    await w.e.idle();
    expect((await w.view()).waiting).toEqual([]);
  });
  it('оценили раньше, чем программа запоминала выпуски: узнаёт сама, без модели; GitHub молчит — задания остаются, и спрашиваем не без конца', async () => {
    const quit = answers(Object.fromEntries(WAIT.map((id) => [id, 'no' as const])));
    const start = async (list: () => unknown): Promise<{ w: Awaited<ReturnType<typeof world>>; asked: () => number }> => {
      let asked = 0;
      const github: Github = { ...noGithub, status: async () => ({ state: 'ready', login: 'me' }), repo: async (n: string) => ({ name: n, closed: true }) as never, read: async (p: string) => { if (!p.includes('/releases')) return []; asked += 1; return list(); } };
      const w = await world({ unreleased: true, answers: quit, sources: [{ id: 'src-one', kind: 'folder', path: repo({ 'src/sum.ts': 'export const sum = 1;\n' }), remote: `me/old-${Math.random()}` }] }, { github, net: true });
      return { w, asked: () => asked };
    };
    const good = await start(() => []);
    expect((await good.w.view()).quests.map((q) => q.key).sort()).toEqual([...WAIT].sort());
    await good.w.e.api.refreshHeroes();
    await until(async () => (await good.w.view()).waiting.length > 0);
    expect(await good.w.view()).toMatchObject({ waiting: WAIT, quests: [] });
    expect((await good.w.u.tool('list_tasks')).text).not.toContain('Ключ: Р4');
    expect(good.w.f.asks).toHaveLength(0);

    const out = await start(() => [{ draft: false, tag_name: 'v1' }]);
    await out.w.e.api.refreshHeroes();
    await until(async () => out.asked() > 0);
    await out.w.e.idle();
    expect((await out.w.view()).quests.map((q) => q.key).sort()).toEqual([...WAIT].sort());

    const mute = await start(() => { throw new Error('нет сети'); });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (let i = 0; i < 6; i += 1) {
        // Прошлое обновление могло ещё идти: просим снова, пока не спросит. Лишних вопросов это не даёт: их держит время.
        await until(async () => { await mute.w.e.api.refreshHeroes(); return mute.asked() > Math.min(i, 2) && (await mute.w.e.api.state()).waits.length === 0; });
        vi.setSystemTime(Date.now() + 11 * 60_000);
      }
    } finally { vi.useRealTimers(); }
    expect(mute.asked()).toBe(3);
    expect((await mute.w.view()).quests.map((q) => q.key).sort()).toEqual([...WAIT].sort());
  });
  it('агенту — свой потолок: от ответов владельца он не меняется', async () => {
    const own = KIT.checks.filter((c) => c.by === 'owner').map((c) => c.id);
    const texts: string[] = [];
    for (const v of ['yes', 'no', 'na'] as const) {
      const w = await world({ unreleased: true, release: { seen: false, repos: [] }, answers: { ...list, ...Object.fromEntries(own.map((id) => [id, answer(id, v, { judge: { by: 'owner' } })])) } });
      const text = (await w.u.tool('get_hero')).text;
      expect(text).toMatch(/Продукт ещё не выпущен: Р2, Р4, Р5, Р7, Р11 ждут первого выпуска.*выше \d+ он/);
      expect(text).toContain('пока неприменимо, ждёт первого выпуска');
      texts.push(/выше \d+/.exec(text)![0]);
      expect(await w.u.tool('take_task', { task: 'Р4' })).toMatchObject({ bad: true, text: expect.stringContaining('ждёт первого выпуска') as string });
      await closeAll(); dropUsers();
    }
    expect(new Set(texts).size).toBe(1);
  });
});
