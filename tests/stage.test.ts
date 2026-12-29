import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { kitFor, kitOf } from '../src/core/checks.ts';
import { unasked } from '../src/core/levels.ts';
import { EMPTY_USAGE } from '../src/core/usage.ts';
import { RunnerError } from '../src/runners/types.ts';
import { whyLine } from '../src/ui/why.ts';
import { BY, APP, yes, no, fake, engine, draft, closeAll } from './appWorld.ts';
import { repo } from './helpers.ts';

afterEach(closeAll);

describe('для кого продукт', () => {
  it('оцениваем только набор ступени; выше — спрашиваем только недостающее, прежние ответы на месте', async () => {
    const f = fake(yes);
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP), { stage: 'me' }));
    const me = kitFor({ type: 'app', stage: 'me', off: [] });
    await e.api.assess(id, [...me.assessed], BY, true);
    await e.idle();
    const one = await e.view(id);
    const asked = (): string[] => f.asks.flatMap((x) => x.ids);
    expect(asked().length).toBeGreaterThan(15);
    expect(asked().filter((x) => !me.get(x))).toEqual([]);
    expect(one.quests.every((q) => q.checks.every((x) => me.get(x)))).toBe(true);
    expect([one.level.level, one.path.length]).toEqual([one.ready[0]!.level, 1]);

    await e.api.updateHero(id, { stage: 'circle' });
    const two = await e.view(id);
    expect([two.level.level, two.ready[1]!.level]).toEqual([one.ready[1]!.level, one.ready[1]!.level]);
    expect(two.answers).toEqual(one.answers);
    // Смена ступени — шаг пути, но не прогресс.
    expect(two.path.at(-1)).toMatchObject({ from: one.level.level, to: two.level.level, note: 'Теперь для своих', items: [] });
    expect([two.growth.sum, two.changes.at(-1)]).toEqual([0, expect.objectContaining({ note: 'Теперь для своих', stage: 'circle', items: [] })]);

    const before = f.asks.length;
    const lacks = unasked(kitFor(two), two.answers).map((c) => c.id);
    await e.api.assess(id, [...kitFor(two).assessed], BY, true, 'missing');
    await e.idle();
    const three = await e.view(id);
    const extra = f.asks.slice(before).flatMap((x) => x.ids);
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.filter((x) => !lacks.includes(x))).toEqual([]);
    expect(unasked(kitFor(three), three.answers)).toEqual([]);
    for (const x of me.checks) expect(three.answers[x.id]).toEqual(one.answers[x.id]);
    expect([three.runs.at(-1)!.missing, three.assessedAt, three.left]).toEqual([true, one.assessedAt, null]);
    await expect(e.api.assess(id, ['ui'], BY, true, 'missing')).rejects.toThrow('Ответы есть на все');

    // Вниз и после перезапуска: ответы выше ступени не теряются.
    await e.api.updateHero(id, { stage: 'me' });
    await e.close();
    const next = await (await engine(f, e.dir)).view(id);
    expect([next.stage, next.level.level, Object.keys(next.answers).length]).toEqual(['me', one.level.level, Object.keys(three.answers).length]);
    expect(next.changes.filter((c) => c.items?.some((x) => x.cause === 'cut'))).toEqual([]);
  }, 60_000);

  it('обещанный уровень — тот, каким он станет, и с заполненной формой о пользователях', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, [...kitOf('app').assessed], BY, true);
    await e.idle();
    await e.api.saveUsage(id, { ...EMPTY_USAGE, active: 50, paid: 2, started: 20, returned: 1, weeks: 1, at: new Date().toLocaleDateString('sv-SE') });
    for (const stage of ['me', 'circle', 'all', 'circle', 'me', 'all'] as const) {
      const was = await e.view(id);
      await e.api.updateHero(id, { stage });
      const h = await e.view(id);
      expect([stage, h.level.level]).toEqual([stage, was.ready.find((r) => r.stage === stage)!.level]);
      expect(h.ready).toEqual(was.ready);
    }
  });

  it('«Не продолжать» можно вернуть, пока набор проверок прежний и новой оценки не было', async () => {
    let limited = true;
    const f = fake(yes, { fail: (ids) => { if (limited && ids[0]!.startsWith('И')) throw new RunnerError('limit', 'Лимит исчерпан', 'до 18:00'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP), { stage: 'me' }));
    const stop = async (): Promise<void> => { await e.api.assess(id, ['ui', 'sec'], BY, true); await e.idle(); };
    await stop();
    const { left, answers } = await e.view(id);
    expect(left).toMatchObject({ stats: ['ui'], why: 'Лимит исчерпан' });
    await e.api.forgetLeft(id);
    expect(await e.view(id)).toMatchObject({ left: null, answers });
    await e.api.bringBackLeft(id);
    expect((await e.view(id)).left).toEqual(left);
    await expect(e.api.bringBackLeft(id)).rejects.toThrow('Вернуть нечего');
    // Другая ступень — другой набор проверок.
    await e.api.forgetLeft(id);
    await e.api.updateHero(id, { stage: 'all' });
    await expect(e.api.bringBackLeft(id)).rejects.toThrow('Вернуть нечего');
    // Новая оценка главнее прежнего остатка.
    await stop();
    await e.api.forgetLeft(id);
    limited = false;
    await stop();
    await expect(e.api.bringBackLeft(id)).rejects.toThrow('Вернуть нечего');
    expect((await e.view(id)).left).toBeNull();
  });

  it('недостающее прервали: продолжение спрашивает только его, а на ступени ниже продолжать нечего', async () => {
    let limited = false;
    const f = fake(yes, { fail: (ids) => { if (limited && ids[0]!.startsWith('И')) throw new RunnerError('limit', 'Лимит исчерпан', 'до 18:00'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP), { stage: 'me' }));
    await e.api.assess(id, ['ui', 'sec'], BY, true);
    await e.idle();
    await e.api.updateHero(id, { stage: 'all' });
    limited = true;
    await e.api.assess(id, ['ui', 'sec'], BY, true, 'missing');
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['ui'], missing: true });
    limited = false;
    const [before, had] = [f.asks.length, Object.keys((await e.view(id)).answers)];
    await e.api.resume(id, null);
    await e.idle();
    const asked = f.asks.slice(before).flatMap((x) => x.ids);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((x) => had.includes(x))).toEqual([]);
    expect((await e.view(id)).left).toBeNull();
    // Прервали снова и вернулись вниз: там ответы есть на всё.
    await e.api.updateHero(id, { stage: 'me' });
    const file = join(e.dir, 'heroes', `${id}.json`);
    await e.close();
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    writeFileSync(file, JSON.stringify({ ...h, stage: 'all', left: { stats: ['ui', 'sec'], by: BY, at: new Date().toISOString(), why: 'Лимит', until: null, missing: true } }));
    const next = await engine(f, e.dir);
    await next.api.updateHero(id, { stage: 'me' });
    expect((await next.view(id)).left).toBeNull();
  });

  it('взятое задание переживает ступень ниже, а новых по чужим проверкам нет', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.show(id, 'И7');
    await e.start(id);
    await e.api.updateHero(id, { stage: 'me' });
    const h = await e.view(id);
    expect(h.tasks.map((q) => [q.plan.key, q.plan.gains])).toEqual([['И7', []]]);
    expect(h.quests.map((q) => q.key)).toEqual(['И8']);
    await expect(e.api.updateHero(id, { stage: 'world' as 'all' })).rejects.toThrow('Такой ступени нет');
    await expect(e.api.addHero({ ...draft(repo(APP)), stage: null as unknown as 'all' })).rejects.toThrow('Неверный облик');
  });

  it('старый файл: без ступени — для всех, уровень прежний; с галочкой «для себя» — для себя', async () => {
    const one = await engine(fake(yes));
    const ids = [await one.api.addHero(draft(repo(APP))), await one.api.addHero(draft(repo(APP), { name: 'Свой' }))];
    for (const id of ids) { await one.api.assess(id, ['ui', 'use'], BY, true); await one.idle(); }
    const was = (await one.view(ids[0]!)).level.level;
    await one.close();
    for (const [i, id] of ids.entries()) {
      const file = join(one.dir, 'heroes', `${id}.json`);
      const { stage: _, ...h } = JSON.parse(readFileSync(file, 'utf8')) as Hero;
      writeFileSync(file, JSON.stringify({ ...h, usage: i === 1 ? { ...EMPTY_USAGE, own: true, weeks: 4, at: new Date().toISOString().slice(0, 10) } : null }));
    }
    const two = await engine(fake(yes), one.dir);
    const [a, b] = [await two.view(ids[0]!), await two.view(ids[1]!)];
    expect([a.stage, a.level.level, a.path.length]).toEqual(['all', was, 1]);
    expect([b.stage, b.answers['Ц5']!.verdict, b.path.at(-1)!.note]).toEqual(['me', 'yes', 'Теперь для себя']);
  });

  it('в наборе появились проверки: спрашиваем только о них, а история не винит ни код, ни модель', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    const fresh = ['И11', 'И12', 'И13', 'И14'];
    // Так выглядит герой, которого оценили прежним набором.
    for (const x of fresh) delete h.answers[x];
    h.changes.at(-1)!.to = 9;
    writeFileSync(file, JSON.stringify(h));

    const f = fake(yes);
    const two = await engine(f, e.dir);
    const was = await two.view(id);
    expect(was.changes.at(-1)).toMatchObject({ stat: 'ui', from: 9, note: 'Новые условия', items: [] });
    expect(whyLine(was.changes.at(-1)!)).toBe('Сменился список проверок или их вес');
    await two.api.assess(id, ['ui'], BY, true, 'missing');
    await two.idle();
    expect(f.asks.flatMap((x) => x.ids).sort()).toEqual(fresh);
    expect((await two.view(id)).level.stats.ui.unknown).toBe(was.level.stats.ui.unknown - fresh.length);
  });
});
