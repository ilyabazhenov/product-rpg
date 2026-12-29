import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { cleanOff, kitFor } from '../src/core/checks.ts';
import { focusOf } from '../src/core/focus.ts';
import { gate, heroLevel, unasked } from '../src/core/levels.ts';
import { gradeOf } from '../src/core/grade.ts';
import { quests } from '../src/core/quest.ts';
import { ship } from '../src/core/ship.ts';
import { HERO_TYPES, STAGES, STATS, type Answer, type Answers, type Flaw, type Stat, type Verdict } from '../src/core/types.ts';
import { EMPTY_USAGE } from '../src/core/usage.ts';
import { RunnerError } from '../src/runners/types.ts';
import { happenings } from '../src/ui/history.ts';
import { changedHeroes } from '../src/ui/changed.ts';
import { isUnstudied, nameWith, offOf } from '../src/ui/picks.ts';
import { dotText } from '../src/ui/path.ts';
import { APP, BY, closeAll, draft, engine, fake, flaw, no, yes } from './appWorld.ts';
import { g, put, repo } from './helpers.ts';

afterEach(closeAll);

const AT = '2026-12-20T10:00:00.000Z';
const ans = (id: string, verdict: Verdict, flaws: Flaw[] = []): Answer => ({ id, verdict, why: 'причина', evidence: [], judge: { by: 'model', runner: 'claude', model: 'm', effort: 'high' }, at: AT, checkVersion: 1, ...(flaws.length > 0 ? { probe: { outcome: 'found', was: verdict, places: [], flaws } } : {}) });
const place = (harm: boolean): Flaw => ({ what: 'Запись пропадает', harm, file: 'src/a.ts', line: 1, quote: 'x' });
const APP_ALL = { type: 'app', stage: 'all' } as const;
const all = (v: Verdict): Answers => Object.fromEntries(kitFor({ ...APP_ALL, off: [] }).checks.map((c) => [c.id, ans(c.id, v)]));

describe('набор с выключенными характеристиками', () => {
  it('у каждого типа и ступени обязательное остаётся при любом выборе, а остальное выключенное уходит', () => {
    for (const type of HERO_TYPES) for (const stage of STAGES) {
      const whole = kitFor({ type, stage, off: [] });
      for (const off of [...STATS.map((s) => [s]), [...STATS]]) {
        const kit = kitFor({ type, stage, off });
        expect([type, stage, off, kit.checks.map((c) => c.id)]).toEqual([type, stage, off, whole.checks.filter((c) => c.wound || !off.includes(c.stat)).map((c) => c.id)]);
        expect(gate(kit, {}).total).toBe(gate(whole, {}).total);
        expect(kit.stats).toEqual(whole.stats.filter((s) => kit.of(s).length > 0));
      }
      expect(kitFor({ type, stage, off: [...STATS] }).checks.length).toBeGreaterThan(0);
    }
  });
  it('у приложения без скорости, релиза и ИИ 61 проверка из 81', () => {
    const kit = kitFor({ ...APP_ALL, off: ['sp', 'rel', 'ai'] });
    expect([kit.checks.length, kit.of('ai').length, kit.stats.includes('sp'), kit.assessed.includes('rel')]).toEqual([61, 2, false, false]);
  });
  it('порядок и повторы выбор не меняют, чужое отбрасываем', () => {
    expect(cleanOff(['ai', 'sp', 'ai', 'нет', 7, null])).toEqual(['sp', 'ai']);
    for (const bad of [undefined, null, 'sp', { sp: true }, 5]) expect(cleanOff(bad)).toEqual([]);
    expect(kitFor({ ...APP_ALL, off: ['ai', 'sp'] })).toBe(kitFor({ ...APP_ALL, off: ['sp', 'ai'] }));
  });
  it('найденное критичное держит выпуск и остаётся в заданиях, а в уровень не идёт', () => {
    const off: Stat[] = ['sec', 'sp'];
    for (const id of ['Б9', kitFor({ ...APP_ALL, off: [] }).of('sp')[0]!.id]) {
      const h = { ...APP_ALL, off, answers: { ...all('yes'), [id]: ans(id, 'no', [place(true)]) }, chats: true, unreleased: false };
      const kit = kitFor(h);
      expect(ship(kit, h)!.say).not.toBe('ship');
      expect(quests(kit, h.answers).map((q) => [q.key, q.shelf, q.gains.filter((g) => g.from !== g.to)])).toEqual([[id, 'critical', []]]);
      expect(focusOf(kit, h, false)!.top.map((r) => r.plan.key)).toEqual([id]);
      expect(heroLevel(kit, h.answers)).toMatchObject({ level: 100, unknown: 0 });
      // Оценка о нём спросит: исправленное иначе держало бы выпуск до проверки заданием.
      const { stat } = kit.get(id)!;
      expect([kit.assessed.includes(stat), kit.asks(stat).some((c) => c.id === id), kit.of(stat).some((c) => c.id === id)]).toEqual([true, true, false]);
      expect(unasked(kit, h.answers)).toEqual([]);
      // Исправили или человек не признал — держать нечего.
      for (const v of ['yes', 'na'] as const) expect(kitFor({ ...h, answers: { ...h.answers, [id]: ans(id, v, [place(true)]) } }).get(id)).toBeUndefined();
      // Некритичное выключенное не показываем.
      const mild = { ...h, answers: { ...h.answers, [id]: ans(id, 'no', [place(false)]) } };
      expect([ship(kitFor(mild), mild)!.say, quests(kitFor(mild), mild.answers)]).toEqual(['ship', []]);
    }
  });
  it('на экране — только выключенное из того, что у продукта есть, и сказано, почему остальное в списке', () => {
    const h = { ...APP_ALL, off: ['sp', 'ai'] as Stat[], answers: {} };
    expect(offOf(h)).toEqual(['sp', 'ai']);
    expect([nameWith(h, 'ui'), nameWith(h, 'ai'), nameWith(h, 'sp')]).toEqual(['Интерфейс', 'ИИ: только обязательное', 'Скорость: только найденное критичное']);
  });
});

describe('смена выбора у героя', () => {
  it('спрашиваем только о включённом; ответы целы, шаг не в прогрессе, выбор переживает перезапуск', async () => {
    const f = fake((id) => (id.startsWith('С') ? no(id) : yes(id)));
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP), { off: ['ai', 'rel', 'ai', 'чужое' as 'ai'] }));
    const one = await e.view(id);
    expect(one.off).toEqual(['rel', 'ai']);
    await e.api.assess(id, [...STATS], BY, true);
    await e.idle();
    const asked = (): string[] => f.asks.flatMap((x) => x.ids);
    const two = await e.view(id);
    expect(asked().length).toBeGreaterThan(15);
    expect(asked().filter((x) => !kitFor(two).get(x))).toEqual([]);

    await e.api.updateHero(id, { off: ['sp'] });
    const three = await e.view(id);
    const promised = heroLevel(kitFor({ ...two, off: ['sp'] }), two.answers).level;
    expect([three.off, three.level.level, three.answers]).toEqual([['sp'], promised, two.answers]);
    expect(three.level.level).toBeGreaterThan(two.level.level!);
    expect(three.quests.every((q) => q.checks.every((x) => !x.startsWith('С')))).toBe(true);
    expect(three.path.at(-1)).toMatchObject({ from: two.level.level, to: three.level.level, note: 'Сменили, что прокачивать', items: [] });
    expect(three.growth.sum).toBe(two.growth.sum);
    expect(happenings(three, Date.now())[0]!.name).toBe('Сменили, что прокачивать');
    const last = three.path.at(-1)!;
    expect(dotText({ at: last.at, from: two.level.level!, to: three.level.level!, own: false, steps: [last] } as Parameters<typeof dotText>[0], Date.now()).lines).toEqual(['Сменили, что прокачивать: сменился набор проверок. В прогресс не входит']);
    expect(three.ready[2]!.level).toBe(three.level.level);

    // Включили обратно: недостающее спросит «Доспросить», и ничего кроме него.
    const before = f.asks.length;
    const lacks = unasked(kitFor(three), three.answers).map((c) => c.id);
    expect(lacks.length).toBeGreaterThan(0);
    await e.api.assess(id, [...STATS], BY, true, 'missing');
    await e.idle();
    expect(f.asks.slice(before).flatMap((x) => x.ids).filter((x) => !lacks.includes(x))).toEqual([]);
    expect(unasked(kitFor(three), (await e.view(id)).answers)).toEqual([]);

    await e.close();
    const next = await engine(f, e.dir);
    expect((await next.view(id)).off).toEqual(['sp']);
    // Тот же выбор в другом порядке — не событие.
    const steps = (await next.view(id)).path.length;
    await next.api.updateHero(id, { off: ['sp', 'sp'] });
    expect((await next.view(id)).path.length).toBe(steps);
  }, 60_000);

  it('обещанный уровень — настоящий и с заполненной «Пользой», а её ответы переживают выключение', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, [...STATS], BY, true);
    await e.idle();
    await e.api.saveUsage(id, { ...EMPTY_USAGE, active: 50, paid: 2, started: 20, returned: 1, weeks: 1, at: new Date().toLocaleDateString('sv-SE') });
    for (const off of [['use'], ['use', 'sp'], [], ['arm'], ['use']] as Stat[][]) {
      const was = await e.view(id);
      await e.api.updateHero(id, { off });
      const h = await e.view(id);
      expect([off, h.level.level, h.answers]).toEqual([off, heroLevel(kitFor({ ...was, off }), was.answers).level, was.answers]);
    }
    const off = await e.view(id);
    await e.api.updateHero(id, { stage: 'me' });
    expect((await e.view(id)).level.level).toBe(off.ready[0]!.level);
  });

  it('прерванный остаток: выключенное из него уходит, а «Вернуть» после смены нечего', async () => {
    const f = fake(yes, { fail: (ids) => { if (/^[ИС]/.test(ids[0]!)) throw new RunnerError('limit', 'Лимит исчерпан', 'до 18:00'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.forgetLeft(id);
    await e.api.updateHero(id, { off: ['arc'] });
    await expect(e.api.bringBackLeft(id)).rejects.toThrow('Вернуть нечего');
    await e.api.assess(id, ['sp'], BY, true);
    await e.idle();
    expect((await e.view(id)).left?.stats).toEqual(['sp']);
    await e.api.updateHero(id, { off: ['sp'] });
    expect((await e.view(id)).left).toBeNull();
    await expect(e.api.assess(id, ['sp'], BY, true)).rejects.toThrow();
  });

  it('пока героя проверяют, выбор не сменить', async () => {
    let free = (): void => undefined;
    const gate = new Promise<void>((r) => { free = r; });
    const e = await engine(fake(yes, { wait: () => gate }));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await expect(e.api.updateHero(id, { off: ['sp'] })).rejects.toThrow();
    expect((await e.view(id)).off).toEqual([]);
    free();
    await e.idle();
  });

  it('старый файл — всё включено, негодный выбор отброшен', async () => {
    const e = await engine(fake(yes));
    const ids = [await e.api.addHero(draft(repo(APP))), await e.api.addHero(draft(repo(APP), { name: 'Второй' }))];
    await e.close();
    for (const [i, off] of [undefined, ['sp', 'game', 3]].entries()) {
      const file = join(e.dir, 'heroes', `${ids[i]!}.json`);
      const { off: _, ...h } = JSON.parse(readFileSync(file, 'utf8')) as Hero;
      writeFileSync(file, JSON.stringify({ ...h, ...(off ? { off } : {}) }));
    }
    const next = await engine(fake(yes), e.dir);
    expect([(await next.view(ids[0]!)).off, (await next.view(ids[1]!)).off]).toEqual([[], ['sp']]);
  });

  it('взятое задание остаётся, хотя его характеристику выключили', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.show(id, 'И7');
    await e.start(id);
    await e.api.updateHero(id, { off: ['ui'] });
    const h = await e.view(id);
    expect(h.tasks.map((q) => q.plan.key)).toEqual(['И7']);
    expect(h.quests.map((q) => q.key)).toEqual(['И8']);
  });

  it('критичное из выключенного перепроверяет обычная оценка: исправили — выпуск свободен', async () => {
    let broken = true;
    const f = fake(yes, { hunt: (id) => (broken && id === 'С3' ? flaw(id) : {}) });
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['sp'], BY, true);
    await e.idle();
    await e.api.updateHero(id, { off: ['sp'] });
    const one = await e.view(id);
    expect([one.quests.map((q) => q.key), kitFor(one).get('С3')?.id]).toEqual([['С3'], 'С3']);
    broken = false;
    put(d, { 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n' });
    g(d, 'commit', '-qam', 'fix');
    await e.api.assess(id, ['sp'], BY, true);
    await e.idle();
    // Спросили только о найденном: остальное в «Скорости» выключено.
    expect(f.asks.at(-1)!.ids).toEqual(['С3']);
    const two = await e.view(id);
    expect([two.answers['С3']!.verdict, two.quests, kitFor(two).get('С3')]).toEqual(['yes', [], undefined]);
  });

  it('читали не всю характеристику: день чтения, слова и коммиты остальных ответов прежние', async () => {
    const e = await engine(fake(yes));
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['sec'], BY, true);
    await e.idle();
    await e.close();
    // Герой прежней версии программы: у ответов нет своего коммита, и читали давно.
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    for (const a of Object.values(h.answers)) { delete a.base; a.at = old; }
    writeFileSync(file, JSON.stringify({ ...h, off: ['sec'], readAt: { sec: old }, runs: h.runs.map((r) => ({ ...r, at: old })), summaries: { sec: 'Прежние слова' } }));
    const head = g(d, 'rev-parse', 'HEAD').trim();
    put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const more = 1;\n` });
    g(d, 'commit', '-qam', 'more');

    const next = await engine(fake(yes), e.dir);
    await next.api.assess(id, ['sec'], BY, true);
    await next.idle();
    const part = await next.view(id);
    const [asked, rest] = [kitFor(part).asks('sec'), kitFor({ ...APP_ALL, off: ['sec'] })];
    const skipped = kitFor({ ...APP_ALL, off: [] }).of('sec').filter((c) => !rest.get(c.id));
    expect([asked.length, skipped.map((c) => c.id)]).toEqual([8, ['Б7', 'Б9']]);
    expect(part.summaries.sec).toBe('Прежние слова');
    for (const c of skipped) expect(Object.values(part.answers[c.id]!.base ?? {}), c.id).toEqual([head]);

    await next.api.updateHero(id, { off: [] });
    const all = await next.view(id);
    expect(all.readAt!.sec).toBe(old);
    expect(changedHeroes({ heroes: [{ ...all, assessedAt: new Date(Date.now() + 1000).toISOString() }], jobs: [] })[0]?.studiedAt).toBe(old);
    expect(await next.api.changesOf(id, ['sec'], BY)).toMatchObject({ old: true, readAt: old, files: 1 });
  });

  it('проверили только изменения — герой больше не среди изменившихся, а давний спор чтение не старит', async () => {
    const e = await engine(fake(yes));
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['sec'], BY, true);
    await e.idle();
    put(d, { 'README.md': 'Новое\n' });
    g(d, 'add', '.');
    g(d, 'commit', '-qm', 'more');
    await e.api.assess(id, ['sec'], BY, true, 'changes');
    await e.idle();
    const h = await e.view(id);
    expect(h.runs.at(-1)!.changes).toBe(true);
    // Правка — между полной оценкой и проверкой изменений.
    const between = new Date((Date.parse(h.readAt!.sec!) + Date.parse(h.runs.at(-1)!.at)) / 2).toISOString();
    expect(changedHeroes({ heroes: [{ ...h, sourceViews: h.sourceViews.map((s) => ({ ...s, lastCommitAt: between })) }], jobs: [] })).toEqual([]);

    await e.api.dispute(id, 'Б7', 'na', 'Не про нас');
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    saved.answers['Б7']!.at = new Date(Date.now() - 60 * 86_400_000).toISOString();
    writeFileSync(file, JSON.stringify(saved));
    const next = await engine(fake(yes), e.dir);
    for (const off of [['sec'], []] as Stat[][]) await next.api.updateHero(id, { off });
    for (const stage of ['me', 'all'] as const) await next.api.updateHero(id, { stage });
    expect(Date.now() - Date.parse((await next.view(id)).readAt!.sec!)).toBeLessThan(600_000);
  });

  it('оценили только выключенное и нашли критичное: уровня нет, но задания и ответ о выпуске видны', () => {
    const answers = { С3: ans('С3', 'no', [place(true)]) };
    const h = { ...APP_ALL, off: ['sp'] as Stat[], answers, grade: null };
    expect([isUnstudied(h), isUnstudied({ ...h, answers: {} }), isUnstudied({ ...h, answers: { С3: ans('С3', 'no', [place(false)]) } })]).toEqual([false, true, true]);
  });

  it('у проверки сменились условия: критичное из выключенного не забываем', async () => {
    const e = await engine(fake(yes, { hunt: (id) => (id === 'С3' ? flaw(id) : {}) }));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['sp'], BY, true);
    await e.idle();
    await e.api.updateHero(id, { off: ['sp'] });
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    for (const a of Object.values(h.answers)) a.checkVersion -= 1;
    writeFileSync(file, JSON.stringify(h));
    const now = await (await engine(fake(yes), e.dir)).view(id);
    expect(now.answers['С3']!.verdict).toBe('unknown');
    expect([kitFor(now).asks('sp').map((c) => c.id), ship(kitFor(now), now)?.say]).toEqual([['С3'], 'fix']);
  });

  it('остаток без единого вопроса не предлагаем: критичное из выключенного приняли', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP), { off: ['sp'] }));
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    writeFileSync(file, JSON.stringify({ ...h, left: { stats: ['sp'], by: BY, at: AT, why: 'Лимит', until: null } }));
    const next = await engine(fake(yes), e.dir);
    expect((await next.view(id)).left).toBeNull();
    await expect(next.api.resume(id, null)).rejects.toThrow();
  });

  it('всё отобранное выключили: показываем отбор по правилам, а не «срочного нет»', () => {
    const answers = { ...all('yes'), С3: ans('С3', 'no', [place(false)]), И7: ans('И7', 'no', [place(false)]) };
    const h = { ...APP_ALL, off: ['sp'] as Stat[], answers, chats: true, unreleased: false, focus: { at: AT, of: 9, picks: [{ check: 'С3', flaw: place(false) }] } };
    expect(focusOf(kitFor(h), h, false)).toMatchObject({ by: 'rules', left: 1, top: [{ plan: { key: 'И7' } }] });
    expect(focusOf(kitFor({ ...h, off: [] }), h, false)).toMatchObject({ by: 'model', left: 1, top: [{ plan: { key: 'С3' } }] });
    // Отобранное исправили: это «сделано», хотя проверка ушла из набора.
    const done = { ...h, answers: { ...answers, С3: ans('С3', 'yes') } };
    expect(focusOf(kitFor(done), done, false)).toMatchObject({ by: 'model', picked: 1, left: 0 });
  });

  it('слово об уровне считаем заново с этого шага', () => {
    const l = { level: 64, checked: 90, studied: true, failed: [] };
    const step = (to: number, note: string) => ({ at: AT, from: null, to, note, title: '', scale: 2 as const, of: 100, items: [] });
    expect([gradeOf(l, [step(80, 'Оценка')]), gradeOf(l, [step(80, 'Оценка'), step(64, 'Сменили, что прокачивать')])]).toEqual(['good', 'fair']);
  });
});
