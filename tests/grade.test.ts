import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, HeroView } from '../src/contract/state.ts';
import { rescale } from '../src/app/apply.ts';
import { createEngine } from '../src/app/engine.ts';
import { kitFor } from '../src/core/checks.ts';
import { gradeOf } from '../src/core/grade.ts';
import { heroLevel } from '../src/core/levels.ts';
import { growth, type Step } from '../src/core/path.ts';
import type { Answer, Stage, Verdict } from '../src/core/types.ts';
import type { Github } from '../src/sources/github.ts';
import { gradeText } from '../src/ui/format.ts';
import { byLevel } from '../src/ui/lines.ts';
import { dotsOf, dotText } from '../src/ui/path.ts';
import { APP, closeAll, draft, engine, fake, noGithub, open, programs, until } from './appWorld.ts';
import { put, repo, tmp } from './helpers.ts';

afterEach(closeAll);
const at = new Date().toISOString();
const step = (from: number | null, to: number, more: Partial<Step> = {}): Step => ({ at, from, to, note: 'Оценка', title: '', scale: 2, of: 100, items: [], ...more });
const now = (level: number | null, checked = 100, failed: string[] = []) => ({ level, checked, failed, studied: level !== null });

describe('уровень словом', () => {
  it('границы; мало данных; без обязательного «отлично» не бывает', () => {
    expect([0, 39, 40, 64, 65, 84, 85, 100].map((n) => gradeOf(now(n)))).toEqual(['weak', 'weak', 'fair', 'fair', 'good', 'good', 'top', 'top']);
    expect([gradeOf(now(90, 49)), gradeOf(now(90, 50)), gradeOf(now(90, 100, ['Б2'])), gradeOf(now(null, 0))]).toEqual(['few', 'top', 'good', null]);
    // Изучили, а ответов нет: это «мало данных», а не «не изучен».
    expect(gradeOf({ ...now(null, 0), studied: true })).toBe('few');
  });
  it('рядом с «Мало данных» числа нет: судить по нему рано', () => {
    const say = (grade: string): string | null => gradeText({ grade, stage: 'all', off: [], level: { level: 40, checked: 46 } } as unknown as HeroView);
    expect(say('few')).toBe('Мало данных, для всех: проверено 46%');
    expect(say('fair')).toBe('Средне для всех: 40 из 100, проверено 46%');
  });
  it('у границы слово не мигает: меняется, когда уровень ушёл за неё на три', () => {
    const walk = (...l: number[]) => gradeOf(now(l.at(-1)!), l.map((to, i) => step(i ? l[i - 1]! : null, to)));
    expect([walk(66, 64), walk(66, 63), walk(66, 62), walk(64, 67), walk(64, 68), walk(66, 64, 66, 63)]).toEqual(['good', 'good', 'fair', 'fair', 'good', 'good']);
    // Большой скачок ведёт сразу туда, где уровень.
    expect([walk(90, 20), walk(20, 90)]).toEqual(['weak', 'top']);
  });
  it('старые уровни и прежняя ступень слово не держат', () => {
    const { scale: _, ...old } = step(null, 90);
    expect(gradeOf(now(64), [old])).toBe('fair');
    expect(gradeOf(now(64), [step(null, 70), step(70, 64, { stage: 'all', note: 'Теперь для всех' })])).toBe('fair');
    expect(gradeOf(now(64), [step(null, 70), step(70, 64, { note: 'Новый подсчёт' })])).toBe('fair');
    // Уровень времён «мало данных» — тоже.
    expect([gradeOf(now(83), [step(null, 100, { checked: 12 })]), gradeOf(now(83), [step(null, 100, { checked: 60 })])]).toEqual(['good', 'top']);
  });
});

describe('герой, которого считали по-старому', () => {
  const ids = kitFor({ type: 'app', stage: 'all', off: [] }).checks.filter((c) => c.by !== 'owner');
  const said = (id: string, verdict: Verdict): Answer => ({ id, verdict, why: 'Причина', evidence: [], judge: { by: 'user' }, at, checkVersion: 1 });
  const answers = Object.fromEntries(ids.map((c, i) => [c.id, said(c.id, i % 3 === 0 ? 'unknown' : i % 3 === 1 ? 'yes' : 'no')]));
  it('один шаг «Новый подсчёт», и это не прогресс; второй запуск его не повторяет, прежнее заработанное на месте', async () => {
    const dir = tmp();
    const one = await engine(fake(() => ({})), dir);
    const id = await one.api.addHero(draft(repo(APP)));
    await one.close();
    const file = `heroes/${id}.json`;
    const h = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Hero;
    const { scale: _, ...worked } = step(20, 30, { items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code', own: true, w: 3 }], of: 30 });
    put(dir, { [file]: JSON.stringify({ ...h, answers, path: [{ ...worked, from: null, to: 20, items: [] }, worked], changes: [{ at, stat: 'ui', from: null, to: 1, note: 'Оценка' }] }) });
    const two = await engine(fake(() => ({})), dir);
    const v = await two.view(id);
    const level = heroLevel(kitFor(v), v.answers).level!;
    expect(level).toBeGreaterThan(30);
    expect(v.path.map((s) => [s.note, s.from, s.to, s.scale])).toEqual([['Оценка', null, 20, undefined], ['Оценка', 20, 30, undefined], ['Новый подсчёт', 30, level, 2]]);
    expect(v.growth.sum).toBe(10);
    expect(v.changes.filter((c) => c.note === 'Новый подсчёт').map((c) => c.stat)).toEqual(['ui']);
    expect(dotText(dotsOf(v.path.slice(-1), Date.now())[0]!, Date.now()).lines.join(' ')).toMatch(/подсч[её]т/);
    await two.close();
    const three = await (await engine(fake(() => ({})), dir)).view(id);
    expect([three.path.length, three.changes.length]).toEqual([v.path.length, v.changes.length]);
  });
  it('у самого старого героя пути нет: скачок объяснён записью в истории, и она одна', () => {
    const h = { type: 'app', stage: 'all', off: [], answers, path: [], changes: [{ at, stat: 'ui', from: null, to: 1, note: 'Оценка' }] } as unknown as Hero;
    expect([rescale(h), rescale(h)]).toEqual([true, false]);
    expect(h.changes.map((c) => [c.stat, c.note, c.scale])).toEqual([['ui', 'Оценка', undefined], ['ui', 'Новый подсчёт', 2]]);
    expect(h.path).toEqual([]);
  });
  it('проверка сломалась и стала «неизвестно»: заработанное не возвращается, а вернулось «да» — возвращается', () => {
    const it1 = (from: Verdict, to: Verdict, own = false) => ({ check: 'И8', from, to, cause: own ? 'code' as const : 'again' as const, ...(own ? { own: true as const } : {}), w: 3 });
    const up = step(65, 80, { of: 20, items: [it1('no', 'yes', true)] });
    const down = step(80, 65, { of: 20, items: [it1('yes', 'no')] });
    const gone = step(65, 76, { of: 17, items: [it1('no', 'unknown')] });
    const back = step(76, 80, { of: 20, items: [it1('unknown', 'yes')] });
    const sum = (...l: Step[]): number => growth([step(null, 65), ...l], Date.now()).sum;
    expect([sum(up), sum(up, down), sum(up, down, gone), sum(up, down, gone, back), sum(up, step(80, 76, { of: 17, items: [it1('yes', 'unknown')] }))]).toEqual([15, 0, 0, 15, 0]);
  });
  it('исправление засчитано ровно на столько, на сколько сдвинуло уровень', () => {
    // 60 из 100 отвечено, половина — «да»: «нет» с весом 3 стало «да».
    const fix = step(50, 55, { of: 60, items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code', own: true, w: 3 }] });
    expect(growth([step(null, 50), fix], Date.now()).sum).toBe(5);
    // Первый ответ на проверку, пусть и плохой, работу не портит.
    const first = step(50, 48, { of: 63, items: [{ check: 'И8', from: 'unknown', to: 'no', cause: 'learned', w: 3 }] });
    expect(growth([step(null, 50), first], Date.now()).sum).toBe(0);
  });
});

describe('цель продукта', () => {
  it('в Оружейной сперва «для всех», внутри — по уровню, «мало данных» после них, неизученные последними', () => {
    const h = (id: string, stage: Stage, level: number | null, grade: string | null = level === null ? null : 'fair') => ({ id, stage, grade, level: { level } }) as unknown as HeroView;
    const list = [h('новый', 'all', null), h('свой', 'me', 99), h('кругу', 'circle', 70), h('мало', 'all', 90, 'few'), h('слабый', 'all', 40), h('сильный', 'all', 60)];
    expect(list.sort(byLevel).map((x) => x.id)).toEqual(['сильный', 'слабый', 'мало', 'кругу', 'свой', 'новый']);
  });
  it('GitHub не ответил — не переспрашиваем при каждом обходе', async () => {
    let asked = 0;
    const github: Github = { ...noGithub, repo: async () => { asked += 1; throw new Error('нет сети'); } };
    const d = repo(APP);
    const e = await createEngine({ dataDir: tmp(), programs, onState: () => undefined, runners: { claude: fake(() => ({})) }, github });
    open.push(e);
    await e.api.saveSettings({ net: true });
    await e.api.addHero(draft(d, { stage: 'circle', sources: [{ id: 'x', kind: 'folder', path: d, remote: 'me/broken' }] }));
    await e.api.refreshHeroes();
    // До входа согласия на сеть нет: настройки могли сброситься, а герои остаться.
    expect(asked).toBe(0);
    await e.api.saveSettings({ welcomed: true });
    for (let i = 0; i < 3; i += 1) await e.api.refreshHeroes();
    // По разу на отставание папки и на открытость.
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThanOrEqual(2);
  });
  it('открытый репозиторий с выпуском: спрашиваем, сами ступень не меняем; «Оставить» — больше не спрашиваем', async () => {
    for (const [name, closed, releases, want] of [['me/open', false, [{ draft: false }], true], ['me/closed', true, [{ draft: false }], false], ['me/draft', false, [{ draft: true }], false], ['me/none', false, [], false]] as const) {
      const asked: string[] = [];
      const github: Github = { ...noGithub, status: async () => ({ state: 'ready', login: 'me' }), repo: async () => ({ name, closed }) as never, read: async (p: string) => { asked.push(p); return p.includes('/releases') ? [...releases] : null; } };
      const d = repo(APP);
      const e = await createEngine({ dataDir: tmp(), programs, onState: () => undefined, runners: { claude: fake(() => ({})) }, github });
      open.push(e);
      await e.api.saveSettings({ welcomed: true, net: true });
      const id = await e.api.addHero(draft(d, { stage: 'circle', sources: [{ id: 'x', kind: 'folder', path: d, remote: name }] }));
      const view = async (): Promise<HeroView> => (await e.api.state()).heroes.find((h) => h.id === id)!;
      await e.api.refreshHeroes();
      await until(async () => (await e.api.state()).waits.length === 0);
      expect([name, (await view()).sourceViews.some((s) => s.open), (await view()).stage]).toEqual([name, want, 'circle']);
      if (!want) continue;
      const before = asked.filter((p) => p.includes('/releases')).length;
      await e.api.refreshHeroes();
      expect(asked.filter((p) => p.includes('/releases'))).toHaveLength(before);
      await e.api.updateHero(id, { keepStage: true });
      await e.api.refreshHeroes();
      expect([(await view()).keptStage, (await view()).sourceViews.some((s) => s.open)]).toEqual(['circle', false]);
    }
  });
});
