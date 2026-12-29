import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEngine, type Engine } from '../src/app/engine.ts';
import type { Effort, Hero, HeroView, Quest, RunRecord } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer } from '../src/core/types.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { RunnerError } from '../src/runners/types.ts';
import type { Github } from '../src/sources/github.ts';
import { savedRuns } from '../src/store/runs.ts';
import { checkedAt } from '../src/ui/path.ts';
import { fake, type Fake } from './fakeRunner.ts';
import { commit, put, repo, tmp } from './helpers.ts';

const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
const AT = '2026-12-20T10:00:00.000Z';
const no = async (): Promise<never> => { throw new Error('сети нет'); };
const github: Github = { status: async () => ({ state: 'missing', login: null }), read: no, repos: async () => [], repo: no, fetch: no, download: async () => undefined };
const answer = (id: string): Answer => ({ id, verdict: 'no', why: `Нет ${id}`, evidence: [], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: kitOf('app').get(id)!.version });
const quest = (title = 'Спрашивать перед удалением'): Quest => ({ id: 'q-one', plan: { key: 'И8', checks: ['И8'], title, why: 'Почему', wound: false, gains: [] }, text: 'Текст', state: 'sent', openedAt: AT, base: {} });
const engines: Engine[] = [];
afterEach(async () => { for (const e of engines.splice(0)) await e.close(); });

async function one(f: Fake, more: Partial<Hero> = {}) {
  const [dir, d] = [tmp(), repo({ 'src/a.ts': 'export const a = 1;\n' })];
  const h: Hero = {
    version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }], createdAt: AT, summaries: {}, unreleased: false, assessedAt: AT,
    answers: { И8: answer('И8') }, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [quest()], trials: [], mayTeach: false, readers: ['claude'], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null, ...more,
  };
  put(dir, { 'heroes/hero-one.json': JSON.stringify(h), 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false }) });
  const e = await createEngine({ dataDir: dir, programs: createPrograms(), onState: () => undefined, runners: { claude: f }, github });
  engines.push(e);
  const view = async (): Promise<HeroView> => (await e.api.state()).heroes[0]!;
  const saved = (): Hero => JSON.parse(readFileSync(join(dir, 'heroes', 'hero-one.json'), 'utf8')) as Hero;
  return { e, d, view, saved, last: async () => (await view()).runs.at(-1)!, check: async () => { await e.api.checkQuest('hero-one', 'q-one', null, BY, false); } };
}

describe('итог запуска', () => {
  it('не приняли, потом приняли: оба запуска в истории, с названием задания, причиной и уровнем', async () => {
    const f = fake('И8');
    const w = await one(f);
    await w.check(); await w.e.idle();
    const { level: before } = (await w.view()).level;
    expect(await w.last()).toMatchObject({ reason: 'recheck', quest: { id: 'q-one', title: 'Спрашивать перед удалением' }, end: { how: 'refused', why: expect.stringContaining('Нет И8') as string } });
    expect((await w.last()).agent).toBeUndefined();
    f.bad.clear();
    commit(w.d, { 'src/b.ts': 'export const b = 1;\n' });
    await w.check(); await w.e.idle();
    const { runs, level } = await w.view();
    expect(runs.map((r) => r.end!.how)).toEqual(['refused', 'accepted']);
    expect(runs[1]!.level).toEqual({ from: before, to: level.level });
    expect(level.level).toBeGreaterThan(before!);
  });
  it('остановил человек — так и сказано; закрыли программу — человека не виним', async () => {
    const f = fake('И8');
    f.hold = new Promise(() => undefined);
    const w = await one(f);
    await w.check();
    await expect.poll(() => f.asked).toBeGreaterThan(0);
    // Идущей проверки среди законченных нет.
    expect((await w.view()).runs).toEqual([]);
    await w.e.api.stop((await w.e.api.state()).jobs[0]!.id); await w.e.idle();
    expect(await w.last()).toMatchObject({ stats: [], end: { how: 'stopped', why: 'Вы остановили проверку' } });
    // Уровень «после» до конца неизвестен: в файле его нет, иначе падение программы записало бы «не изменился».
    const asked = f.asked;
    await w.e.api.assess('hero-one', ['ui'], BY, true);
    await expect.poll(() => f.asked).toBeGreaterThan(asked);
    expect(w.saved().runs.at(-1)).not.toHaveProperty('level');
    await w.e.close();
    expect(w.saved().runs.at(-1)).toMatchObject({ reason: 'assess', stats: [], asked: 1, end: { how: 'stopped', why: expect.stringContaining('прервалась') as string } });
  });
  it('первый запуск сорвался: он записан, а проверенным герой не считается и сменить тип ещё можно', async () => {
    const f = fake();
    f.ask = async () => { throw new RunnerError('limit', 'Лимит до вечера'); };
    const w = await one(f, { answers: {}, assessedAt: null, tasks: [] });
    await w.e.api.assess('hero-one', ['ui', 'sec'], BY, true); await w.e.idle();
    expect(await w.last()).toMatchObject({ stats: [], asked: 2, end: { how: 'failed', why: 'Лимит до вечера' }, level: { from: null, to: null } });
    await w.e.api.forgetLeft('hero-one');
    expect((await w.view()).canRetype).toBe(true);
    const old = { assessedAt: AT, trials: [], runs: [{ ...await w.last(), at: '2026-12-24T10:00:00.000Z' }] };
    expect(checkedAt(old)).toBe(AT);
  });
  it('ключ из слов модели и из названия задания в историю не попадает, даже с невидимым знаком внутри', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const f = fake();
    f.ask = async () => { throw new RunnerError('failed', `Не вышло ${key.slice(0, 9)}\u200b${key.slice(9)} ${'х'.repeat(900)}`); };
    const w = await one(f, { tasks: [quest(`Убрать ${key}`)] });
    await w.check(); await w.e.idle();
    const run = w.saved().runs.at(-1)!;
    expect(run.end!.how).toBe('failed');
    expect(run.end!.why!.length).toBeLessThanOrEqual(400);
    expect(JSON.stringify(run)).not.toContain(key.slice(9));
    expect(JSON.stringify(run)).not.toContain(key.slice(0, 9));
  });
});

describe('запуски из файла', () => {
  const run: RunRecord = { id: 'r', reason: 'recheck', at: AT, ms: 5, by: BY, stats: ['ui'], input: 1, output: 1, usd: null };
  it('старые и новые записи возвращаются как были', () => {
    const list: RunRecord[] = [run, { ...run, id: 'a', agent: 'Codex', accepted: 'Старое' }, { ...run, id: 'n', end: { how: 'refused', why: 'Нет' }, quest: { id: 'q', title: 'Т' }, level: { from: null, to: 40 }, score: { hit: 9, of: 12 }, reread: { files: 6, again: 9, kept: 31 } }];
    expect(savedRuns(structuredClone(list))).toEqual(list);
  });
  it('негодная запись выпадает одна, негодное поле — отдельно от записи', () => {
    const bad = { ...run, end: { how: 'победа' }, quest: { id: 7 }, level: { from: 'x', to: 1 }, score: { hit: 13, of: 12 }, reread: 'x', stats: ['ui', 'чужое'], ms: -1, usd: 'дорого', by: { runner: 'claude' } };
    expect(savedRuns([null, 'x', { ...run, at: 'вчера' }, { ...run, reason: 'чужое' }, bad])).toEqual([{ ...run, ms: 0, by: null }]);
    expect(savedRuns('x')).toEqual([]);
    expect(savedRuns([{ ...run, asked: 'много', cached: {} }, { ...run, asked: -1, cached: null }, { ...run, asked: 11, cached: 5 }])).toEqual([run, { ...run, asked: 0, cached: null }, { ...run, asked: 11, cached: 5 }]);
  });
  it('негодное число расхода — «не сказано», а не ноль, и выпадает одно', () => {
    const paid: RunRecord = { ...run, usd: 2, turns: 3, cached: 1, unpriced: { input: 5, output: 1, cached: null }, uncounted: 4, pays: 'key', model: 'm-1' };
    expect(savedRuns(structuredClone([paid]))).toEqual([paid]);
    expect(savedRuns([{ ...paid, usd: -1, turns: -1, cached: -5, unpriced: { input: 'x', output: 1 }, uncounted: -4, pays: 'кредит', model: 7 }])).toEqual([{ ...run, usd: null, turns: null, cached: null }]);
    expect(savedRuns([{ ...paid, unpriced: { input: 5, output: 1, cached: -1 } }])[0]!.unpriced).toEqual({ input: 5, output: 1, cached: null });
  });
  it('запуск агента с испорченным именем остаётся запуском агента: предел за сутки его считает', () => {
    expect(savedRuns([{ ...run, agent: 5 }, { ...run, agent: '' }]).map((r) => r.agent)).toEqual(['?', '?']);
  });
});
