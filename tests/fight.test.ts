import { existsSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HeroView } from '../src/contract/state.ts';
import { RunnerError } from '../src/runners/types.ts';
import { BY, APP, no, fake, engine, draft, until, print, closeAll } from './appWorld.ts';
import { library } from './fakeVitest.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

afterEach(closeAll);

describe('испытание', () => {
  const idea = (before: string, after: string, title = before) => ({ title, file: 'src/sum.ts', before, after, hidden: true });
  it('бой, пробитая атака, задание, защита и спор', async () => {
    const d = repo(APP);
    symlinkSync(library(), join(d, 'node_modules'));
    const was = print(d);
    const f = fake(no, { attacks: () => [idea('a + b', 'a - b', 'Сумма неверна'), idea('a * 2', 'a * 3', 'Удвоение неверно'), idea('нет такого', 'x'), { ...idea('a', 'b'), file: '../../etc/passwd' }] });
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    expect(await e.api.guessTests(id)).toMatchObject({ command: 'npm test', install: null });
    await e.api.trial(id, 11, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    let h = await e.view(id);
    const t = h.trials[0]!;
    expect(t.refused).toBeUndefined();
    expect(t.attacks.map((a) => [a.title, a.outcome])).toEqual([['Сумма неверна', 'blocked'], ['Удвоение неверно', 'missed']]);
    expect(t).toMatchObject({ bet: 11, tests: 2, broken: [], flaky: [] });
    expect(h.answers['К1']).toMatchObject({ verdict: 'yes', judge: { by: 'trial' } });
    expect(h.answers['К6']!.verdict).toBe('unknown');
    expect(h.answers['К2']!.verdict).toBe('no');
    expect(h.answers['А2']!.verdict).toBe('no');
    expect(h.level.stats.tst.level).not.toBeNull();
    expect(h.changes.at(-1)).toMatchObject({ stat: 'tst', from: null, note: 'Испытание' });
    expect(print(d)).toBe(was);
    expect(readdirSync(join(e.dir, 'trials'))).toEqual([]);

    await e.attack(id, t.attacks[1]!.id);
    await e.start(id);
    put(d, { 'src/quiet.test.ts': "import { expect, it } from 'vitest';\nimport { quiet } from './sum.ts';\nit('удваивает', () => expect(quiet(2)).toBe(4));\n" });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    h = await e.view(id);
    expect(h.quest).toMatchObject({ state: 'done' });
    expect(h.trials[0]!.attacks[1]).toMatchObject({ outcome: 'missed', defended: true });
    expect(h.answers['К6']!.verdict).toBe('unknown');
    await e.api.disputeAttack(id, t.attacks[1]!.id);
    await e.idle();
    expect((await e.view(id)).trials[0]!.attacks[1]!.outcome).toBe('disputed');
  }, 120_000);
  it('тесты починили — прогресс; на том же коммите прошли сами по себе — нет', async () => {
    const flag = join(tmp(), 'ready');
    const test = (x: string): string => `import { existsSync } from 'node:fs';\nimport { expect, it } from 'vitest';\nit('ждёт', () => expect(${x}).toBe(true));\n`;
    for (const [own, before] of [[true, 'false'], [false, `existsSync(${JSON.stringify(flag)})`]] as const) {
      const d = repo({ ...APP, 'src/sum.test.ts': test(before) });
      symlinkSync(library(), join(d, 'node_modules'));
      const e = await engine(fake(no, { attacks: () => [] }));
      const id = await e.api.addHero(draft(d));
      const fight = async (): Promise<HeroView> => { await e.api.trial(id, 1, { command: 'npm test', install: null }, BY, true); await e.idle(); return e.view(id); };
      expect((await fight()).answers['К1']).toMatchObject({ verdict: 'no', base: expect.any(Object) as object });
      if (own) commit(d, { 'src/sum.test.ts': test('true') }); else writeFileSync(flag, '');
      const h = await fight();
      expect(h.answers['К1']!.verdict).toBe('yes');
      expect(h.path.at(-1)!.items.find((x) => x.check === 'К1')!.own).toBe(own || undefined);
      expect(h.growth.sum > 0).toBe(own);
    }
  }, 120_000);
  it('проверка типов, которая пишет файлы рядом с кодом, бою не мешает; сорвался бой — К1 всё равно отвечена', async () => {
    const files = { ...APP, 'package.json': APP['package.json'].replace('"vitest run"', '"vitest run","typecheck":"cp good.txt src/sum.js"'), 'good.txt': 'export const sum = (a, b) => a + b;\nexport const quiet = (a) => a * 2;\n', 'src/sum.test.ts': APP['src/sum.test.ts'].replace('./sum.ts', './sum') };
    for (const attacks of [() => [idea('a + b', 'a - b')], () => { throw new RunnerError('limit', 'Лимит исчерпан'); }]) {
      const d = repo(files);
      // Настоящий vitest: импорт без расширения находит `sum.js` раньше `sum.ts`, замена так не умеет.
      symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
      const e = await engine(fake(no, { attacks }));
      const id = await e.api.addHero(draft(d));
      await e.api.trial(id, 1, { command: 'npm test', install: null }, BY, true);
      await e.idle();
      const h = await e.view(id);
      expect(h.trials[0]!.attacks.map((a) => a.outcome)).toEqual(h.trials[0]!.refused ? [] : ['blocked']);
      expect(h.answers['К1']).toMatchObject({ verdict: 'yes', why: expect.stringContaining('ошибок типов нет') as string });
    }
  }, 60_000);
  it('остановленный бой: уровня нет, расход записан', async () => {
    const d = repo(APP);
    symlinkSync(library(), join(d, 'node_modules'));
    const f = fake(no);
    let asked = 0;
    f.ask = async (a) => {
      asked += 1;
      if (!a.signal!.aborted) await new Promise((r) => a.signal!.addEventListener('abort', r));
      throw Object.assign(new RunnerError('stopped', 'Остановлено'), { usage: { input: 70, output: 7, usd: null, turns: 3, cached: 60 } });
    };
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 3, { command: 'npm test', install: null }, BY, true);
    await until(async () => asked === 2);
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    const h = await e.view(id);
    expect(h.trials).toEqual([]);
    expect(h.runs).toHaveLength(1);
    // Два вопроса сразу: атаки и чтение тестов.
    expect(h.runs[0]).toMatchObject({ reason: 'trial', stats: [], input: 140, turns: 6 });
  }, 60_000);
  it('модель отказала при чтении тестов: бой засчитан, прочитанное осталось, о сбое сказано', async () => {
    const d = repo(APP);
    symlinkSync(library(), join(d, 'node_modules'));
    // Первый вопрос — о тестах, он проходит; на втором, об архитектуре, модель отказывает.
    const f = fake(no, { attacks: () => [idea('a + b', 'a - b', 'Сумма неверна')], fail: (ids) => { if (ids.includes('А2')) throw new RunnerError('limit', 'Лимит Claude Code исчерпан'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 1, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(h.trials[0]).toMatchObject({ unread: 'Лимит Claude Code исчерпан' });
    expect(h.trials[0]!.refused).toBeUndefined();
    expect(h.trials[0]!.attacks).toHaveLength(1);
    expect(h.answers['К2']!.verdict).toBe('no');
    expect(h.answers['А2']).toBeUndefined();
  }, 60_000);
  it('падающие тесты: боя нет, причина и задание есть', async () => {
    const d = repo({ ...APP, 'src/bad.test.ts': "import { expect, it } from 'vitest';\nit('сломан', () => expect(1).toBe(2));\n" });
    symlinkSync(library(), join(d, 'node_modules'));
    const f = fake(no);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 3, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(h.trials[0]!.refused).toContain('сломан');
    expect(h.answers['К1']!.verdict).toBe('no');
    expect(f.asks).toEqual([]);
    expect(h.quests.map((q) => q.key)).toContain('К1');
  }, 60_000);
  const TYPED = { ...APP, 'package.json': '{"type":"module","name":"demo","devDependencies":{"vitest":"*"},"scripts":{"test":"vitest run"}}', 'tsconfig.json': '{"compilerOptions":{"strict":true,"noEmit":true,"module":"nodenext","allowImportingTsExtensions":true},"include":["src"]}', 'src/n.ts': "export const n: number = 'x';\n" };
  async function typed(d: string): Promise<{ e: Awaited<ReturnType<typeof engine>>; id: string }> {
    symlinkSync(library(), join(d, 'node_modules'));
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 0, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    expect((await e.view(id)).answers['К1']!.verdict).toBe('no');
    await e.show(id, 'К1');
    await e.copy(id);
    return { e, id };
  }
  it('папка без git: ничего не сделано — задание о типах не закрыто', async () => {
    const d = tmp();
    put(d, TYPED);
    const { e, id } = await typed(d);
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest).toMatchObject({ state: 'failed' });
    expect((await e.view(id)).answers['К1']!.verdict).toBe('no');
  }, 120_000);
  it('работа в рабочей копии без своих библиотек: берёт их из основной папки', async () => {
    const d = repo(TYPED);
    const { e, id } = await typed(d);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(w, { 'src/n.ts': 'export const n: number = 1;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works.find((x) => x.kind === 'worktree')!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest).toMatchObject({ state: 'done' });
    expect(existsSync(join(w, 'node_modules'))).toBe(false);
  }, 120_000);
  it('остановка посреди боя ничего не оставляет', async () => {
    const d = repo(APP);
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(d));
    await e.api.trial(id, 3, { command: 'sleep 40', install: null }, BY, true);
    await until(async () => (await e.api.state()).jobs[0]?.trial?.phase === 'clean');
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    expect((await e.view(id)).trials).toEqual([]);
    expect(readdirSync(join(e.dir, 'trials'))).toEqual([]);
  });
});
