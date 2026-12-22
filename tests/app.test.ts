import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { type Github } from '../src/sources/github.ts';
import { BY, APP, none, yes, no, fake, noGithub, engine, draft, closeAll, type Fake, type Say } from './appWorld.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

const KIT = kitOf('app');
afterEach(closeAll);

describe('настройки', () => {
  it('не записались — не действуют, и две неудачи подряд прежнего не портят', async () => {
    const e = await engine(fake(yes));
    const net = async (): Promise<boolean> => (await e.api.state()).settings.net;
    chmodSync(e.dir, 0o500);
    try {
      const all = await Promise.allSettled([e.api.saveSettings({ net: true, updates: false }), e.api.saveSettings({ net: false }), e.api.saveSettings({ net: true })]);
      expect(all.map((x) => x.status)).toEqual(['rejected', 'rejected', 'rejected']);
      expect((await e.api.state()).settings).toMatchObject({ net: false, updates: true });
    } finally { chmodSync(e.dir, 0o700); }
    await e.api.saveSettings({ net: true });
    // Закрыли сразу после нескольких нажатий: последнее на диске.
    for (const net of [false, true, false, true]) void e.api.saveSettings({ net });
    await e.close();
    expect([await net(), (JSON.parse(readFileSync(join(e.dir, 'settings.json'), 'utf8')) as { net: boolean }).net]).toEqual([true, true]);
  });
});

describe('диск отказал', () => {
  const onDisk = (dir: string, id: string): Hero => JSON.parse(readFileSync(join(dir, 'heroes', `${id}.json`), 'utf8')) as Hero;
  it('оценка не пропала: ответы в памяти, окно знает причину, а после починки всё на диске', async () => {
    let shut = (): void => undefined;
    const e = await engine(fake(no, { wait: async () => shut() }));
    const id = await e.api.addHero(draft(repo(APP)));
    const heroes = join(e.dir, 'heroes');
    shut = () => chmodSync(heroes, 0o500);
    try {
      await e.api.assess(id, ['ui', 'sp'], BY, true);
      await e.idle();
      const s = await e.api.state();
      expect(s.unsaved).toContain(`Нет доступа к ${heroes}`);
      expect(s.unsaved).not.toMatch(/EACCES|\.tmp/);
      expect(s.heroes[0]!.left).toBeNull();
      expect(Object.keys(s.heroes[0]!.answers).length).toBeGreaterThan(3);
      expect(onDisk(e.dir, id).answers).toEqual({});
      await e.api.saveAgain();
      expect((await e.api.state()).unsaved).not.toBeNull();
    } finally { chmodSync(heroes, 0o700); }
    await e.api.saveAgain();
    expect((await e.api.state()).unsaved).toBeNull();
    expect(Object.keys(onDisk(e.dir, id).answers)).toEqual(Object.keys((await e.view(id)).answers));
  });
  it('место появилось перед самым выходом: закрытие записывает последнее', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    chmodSync(join(e.dir, 'heroes'), 0o500);
    try { await e.api.updateHero(id, { name: 'Новое имя' }); } finally { chmodSync(join(e.dir, 'heroes'), 0o700); }
    expect(onDisk(e.dir, id).name).toBe('Демо');
    await e.close();
    expect(onDisk(e.dir, id).name).toBe('Новое имя');
  });
  it('герой не удалился — остаётся в отряде', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    chmodSync(e.dir, 0o500);
    try { await expect(e.api.removeHero(id)).rejects.toThrow('Герой не удалён. Нет доступа'); } finally { chmodSync(e.dir, 0o700); }
    expect((await e.api.state()).heroes.map((h) => h.id)).toEqual([id]);
  });
});

describe('герой', () => {
  it('папка узнаётся, двойника нет, данные переживают перезапуск', async () => {
    const d = repo(APP);
    g(d, 'remote', 'add', 'origin', 'git@github.com:me/demo.git');
    const e = await engine(fake(yes));
    mkdirSync(join(d, 'src/deep'));
    const found = await e.api.inspectFolder(join(d, 'src')).catch((x: Error) => x.message);
    // Временная папка в списке проектов не нужна, поэтому проверяем добавление напрямую.
    expect(found).toContain('временная');
    const id = await e.api.addHero(draft(d, { sources: [{ id: 'x', kind: 'folder', path: d, remote: 'me/demo' }] }));
    await expect(e.api.addHero(draft(d))).rejects.toThrow('Один продукт — один герой');
    await expect(e.api.addHero(draft('/x', { sources: [{ id: 'y', kind: 'repo', repo: 'Me/Demo', branch: null, closed: false, sizeKb: 1, fetchedAt: null }] }))).rejects.toThrow('Один продукт');
    await e.close();
    const again = await engine(fake(yes), e.dir);
    expect(await again.view(id)).toMatchObject({ name: 'Демо', assessedAt: null, level: { level: null } });
  });
  it('папку перенесли — просит новую; удалённого можно вернуть', async () => {
    const d = repo(APP);
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(d));
    renameSync(d, `${d}-2`);
    await e.api.refreshHeroes();
    await e.api.refreshHeroes();
    expect((await e.view(id)).sourceViews[0]).toMatchObject({ problem: 'moved' });
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['ui'], why: expect.stringContaining('больше нет') as string });
    await e.api.removeHero(id);
    expect(await e.view(id)).toBeUndefined();
    await e.api.restoreHero(id);
    expect((await e.view(id)).name).toBe('Демо');
  });
});

describe('задание и перепроверка', () => {
  async function ready(say: Say): Promise<{ e: Awaited<ReturnType<typeof engine>>; id: string; d: string; f: Fake }> {
    const d = repo(APP);
    const f = fake(say);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    return { e, id, d, f };
  }
  it('незакоммиченная работа: уровень растёт с пометкой, после коммита пометка снимается', async () => {
    let fixed = false;
    const { e, id, d, f } = await ready((c) => (fixed ? yes(c) : no(c)));
    const first = (await e.view(id)).quests[0]!;
    expect(first).toMatchObject({ checks: ['И8'], wound: true });
    await e.show(id, first.key);
    const link = await e.start(id);
    expect(decodeURIComponent(link)).toContain(`folder=${d}`);
    expect(decodeURIComponent(link)).toContain('Задание ProductRPG: Демо');
    await e.api.refreshHeroes();
    expect((await e.view(id)).works).toEqual([]);
    put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 1;\n` });
    fixed = true;
    await e.api.refreshHeroes();
    const work = (await e.view(id)).works[0]!;
    expect(work).toMatchObject({ kind: 'folder', committed: false });
    const asked = f.asks.length;
    await e.check(id, work.path, null, false);
    await e.idle();
    let h = await e.view(id);
    expect(f.asks.slice(asked).map((x) => x.ids)).toEqual([['И8']]);
    expect(f.asks.at(-1)!.a.prompt).not.toContain('Нет И8');
    // «Да» по заданию тоже пробуют опровергнуть.
    expect(f.hunts.at(-1)!.ids).toEqual(['И8']);
    expect(h.quest).toMatchObject({ state: 'done' });
    expect(h.answers['И8']).toMatchObject({ verdict: 'yes', uncommitted: true });
    expect(h.scenes[0]).toMatchObject({ stat: 'ui', healed: ['И8'] });
    await e.api.seen(id);
    g(d, 'add', '-A');
    commit(d, {});
    await e.api.refreshHeroes();
    h = await e.view(id);
    expect(h.scenes).toEqual([]);
    expect(h.answers['И8']!.uncommitted).toBeUndefined();
  });
  it('работа в отдельной копии: пометка снимается, только когда сделанное попало в продукт', async () => {
    let fixed = false;
    const { e, id, d } = await ready((c) => (fixed ? yes(c) : no(c)));
    await e.show(id, 'И8');
    await e.start(id);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    put(w, { 'src/undo.ts': 'export const undo = 2;\n' });
    g(w, 'mv', 'src/sum.test.ts', 'src/sum2.test.ts');
    fixed = true;
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    await e.api.refreshHeroes();
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', uncommitted: true });
    commit(d, { 'посторонний.txt': '1' });
    await e.api.refreshHeroes();
    expect((await e.view(id)).answers['И8']!.uncommitted).toBe(true);
    // Копия отстала от продукта, и её проверили ещё раз: чужой новый файл — не её работа.
    await e.show(id, 'И8');
    await e.copy(id);
    put(w, { 'src/sum.ts': `${APP['src/sum.ts']}// ещё\n` });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works.find((x) => x.kind === 'worktree')!.path, null, false);
    await e.idle();
    commit(w, {});
    g(d, 'merge', '-q', '--squash', 'fix');
    commit(d, {});
    await e.api.refreshHeroes();
    expect((await e.view(id)).answers['И8']!.uncommitted).toBeUndefined();
  });
  it('герой только с репозиторием GitHub: проверка смотрит свежую версию', async () => {
    const src = repo(APP);
    const hub: Github = { ...noGithub, repo: async () => ({ name: 'o/r', sizeKb: 1, closed: false, branch: 'main' }) as Awaited<ReturnType<Github['repo']>>,
      fetch: async (_r, dir) => { if (!existsSync(join(dir, 'HEAD'))) { mkdirSync(dir, { recursive: true }); g(dir, 'init', '-q', '--bare', '.'); } g(dir, 'fetch', '-q', src, '+refs/heads/*:refs/heads/*', '+HEAD:refs/prpg/head'); } };
    const f = fake(no);
    const e = await engine(f, tmp(), hub);
    const id = await e.api.addHero(draft('', { sources: [{ id: 'x', kind: 'repo', repo: 'o/r', branch: null, closed: false, sizeKb: 1, fetchedAt: null }] }));
    await e.idle();
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.show(id, 'И8');
    await e.copy(id);
    commit(src, { 'src/undo.ts': 'export const undo = 2;\n' });
    let seen = false;
    const ask = f.ask.bind(f);
    f.ask = async (a) => { seen = existsSync(join(a.dir, 'src/undo.ts')); return ask(a); };
    await e.check(id, null, null, false);
    await e.idle();
    expect(seen).toBe(true);
  });
  it('этапы проверки: поиск исключений ждём сразу, второе мнение появляется по ходу, до поиска не дошло — его нет', async () => {
    for (const [touched, after, want] of [
      [true, yes, [['read', 'look read hunt'], ['hunt', 'look read hunt']]],
      [false, yes, [['read', 'look read hunt'], ['hunt', 'look read hunt'], ['second', 'look read hunt second']]],
    ] as const) {
      let say: Say = no;
      const f = fake((id, n) => say(id, n));
      const e = await engine(f);
      const d = repo(APP);
      const id = await e.api.addHero(draft(d));
      await e.api.assess(id, ['ui'], BY, true);
      await e.idle();
      await e.show(id, 'И8');
      await e.start(id);
      say = after;
      if (touched) { commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 2;\n` }); await e.api.refreshHeroes(); }
      const seen: unknown[] = [];
      const ask = f.ask.bind(f);
      f.ask = async (a) => { const { check } = (await e.api.state()).jobs[0]!; seen.push([check!.at, check!.plan.join(' ')]); return ask(a); };
      await e.check(id, (await e.view(id)).works[0]?.path ?? null, null, false);
      expect((await e.api.state()).jobs[0]!.check).toEqual({ plan: ['look', 'read', 'hunt'], at: 'look' });
      await e.idle();
      expect(seen).toEqual(want);
    }
  });
  it('расчёт не справился и передал вопрос исполнителю: этап чтения появляется по ходу, лишнего не обещаем', async () => {
    const d = repo({ ...APP, 'src/a.c': '#define DATA "/Users/anna/data"\n' });
    const f = fake(yes);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['prt'], BY, true);
    await e.idle();
    expect((await e.view(id)).answers['П5']).toMatchObject({ verdict: 'no', judge: { by: 'program' } });
    await e.show(id, 'П5');
    await e.start(id);
    // Личный это путь или путь сервера, расчёт решить не может.
    commit(d, { 'src/a.c': 'int a;\n', 'src/a.ts': "const d = '/home/deploy/app';\n" });
    await e.api.refreshHeroes();
    const seen: string[] = [];
    const ask = f.ask.bind(f);
    f.ask = async (a) => { a.onStep?.('src/sum.ts'); const { check } = (await e.api.state()).jobs[0]!; seen.push(`${check!.at}: ${check!.plan.join(' ')}`); return ask(a); };
    await e.check(id, (await e.view(id)).works[0]?.path ?? null, null, false);
    expect((await e.api.state()).jobs[0]!.check).toEqual({ plan: ['look', 'count'], at: 'look' });
    await e.idle();
    // Исключений эта проверка не ищет, поэтому и не обещаем.
    expect(seen).toEqual(['read: look count read']);
  });
  it('пользователь сам сказал «нет», сделал — ответ проверки заменяет его слова', async () => {
    const { e, id, d } = await ready(yes);
    await e.api.dispute(id, 'И8', 'no', 'Не отменяется');
    await e.show(id, 'И8');
    await e.start(id);
    commit(d, { 'src/undo.ts': 'export const undo = 2;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest!.state).toBe('done');
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', judge: { by: 'model' } });
  });
  it('опасное починили, а проверить всё нечем: задание закрыто с оговоркой, новый пробел — не закрыто', async () => {
    for (const [gaps, state] of [[['requirements.txt: версии не закреплены: flask'], 'done'], [['requirements.txt: не видно, перечислены ли вложенные библиотеки'], 'failed']] as const) {
      const d = repo({ ...APP, 'requirements.txt': 'flask\n' });
      const first = await engine(fake(no));
      const id = await first.api.addHero(draft(d));
      await first.close();
      const h = JSON.parse(readFileSync(join(first.dir, `heroes/${id}.json`), 'utf8')) as Hero;
      h.answers['Б2'] = { id: 'Б2', verdict: 'no', why: 'Критические или высокие уязвимости в left 1.0.0', evidence: [], gaps: [...gaps], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: KIT.get('Б2')!.version };
      put(first.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
      const f = fake(no);
      const e = await engine(f, first.dir);
      await e.show(id, 'Б2');
      await e.start(id);
      commit(d, { 'a.txt': '1' });
      await e.api.refreshHeroes();
      await e.check(id, (await e.view(id)).works[0]!.path, null, false);
      await e.idle();
      // Второй раз ответ в карточке уже «неизвестно», а помнить надо то, с чем задание брали.
      if (state === 'failed') { commit(d, { 'a.txt': '2' }); await e.api.refreshHeroes(); await e.check(id, (await e.view(id)).works[0]!.path, null, false); await e.idle(); expect((await e.view(id)).quest!.gaps).toEqual({ Б2: gaps }); }
      const v = await e.view(id);
      expect(v.quest).toMatchObject({ state, reason: expect.stringContaining('requirements.txt') as string });
      expect(v.answers['Б2']!.verdict).toBe('unknown');
      expect(f.asks).toEqual([]);
    }
  });
  it('не доделали: уровень на месте, причина названа', async () => {
    const { e, id, d } = await ready(no);
    await e.show(id, 'И8');
    await e.start(id);
    commit(d, { 'a.txt': '1' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    const h = await e.view(id);
    expect(h.quest).toMatchObject({ state: 'failed', reason: 'Нет И8' });
    expect(h.level.wounds).toContain('И8');
    expect(h.scenes).toEqual([]);
    // Не согласились с проверкой прямо в задании: оно закрыто, уровень посчитан по вашим словам.
    await e.api.dispute(id, 'И8', 'yes', 'Встреча восстанавливается из «Удалённых»');
    const after = await e.view(id);
    expect(after.quest).toMatchObject({ state: 'done', byUser: true, reason: 'Нет И8' });
    expect(after.answers['И8']).toMatchObject({ verdict: 'yes', judge: { by: 'user' } });
    expect(after.level.wounds).not.toContain('И8');
    expect(after.path.at(-1)!.title).toBe(after.quest!.plan.title);
    // Вернули ответ проверки: задание снова не засчитано, с прежней причиной.
    await e.api.undispute(id, 'И8');
    const again = await e.view(id);
    expect(again.quest).toMatchObject({ state: 'failed', reason: 'Нет И8' });
    expect(again.quest!.byUser).toBeUndefined();
    expect(again.level.wounds).toContain('И8');
  });
  it('несогласие закрывает только незасчитанное задание: взятое и отданное в работу остаются', async () => {
    const { e, id } = await ready(no);
    await e.show(id, 'И8');
    await e.api.dispute(id, 'И8', 'almost', 'Почти');
    expect((await e.view(id)).quest!.state).toBe('open');
    await e.start(id);
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть в меню');
    expect((await e.view(id)).quest!.state).toBe('sent');
  });
  it('работа в отдельной копии видна и проверяется именно она', async () => {
    const { e, id, d, f } = await ready(no);
    await e.show(id, 'И8');
    await e.start(id);
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    await e.api.refreshHeroes();
    expect((await e.view(id)).works).toEqual([]);
    put(w, { 'src/undo.ts': 'export const undo = 2;\n' });
    await e.api.refreshHeroes();
    const work = (await e.view(id)).works[0]!;
    expect(work).toMatchObject({ kind: 'worktree', label: 'копия fix' });
    let seen = false;
    const ask = f.ask.bind(f);
    f.ask = async (a) => { seen = existsSync(join(a.dir, 'src/undo.ts')); return ask(a); };
    await e.check(id, work.path, null, false);
    await e.idle();
    expect(seen).toBe(true);
  });
  it('урок берётся у своего героя только с разрешения', async () => {
    const e = await engine(fake((id, n) => (n === 1 && id === 'Н7' ? { ...yes(id), evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 2, quote: 'export const quiet' }] } : no(id))));
    const t = await e.api.addHero(draft(repo(APP), { name: 'Учитель' }));
    const id = await e.api.addHero(draft(repo(APP), { name: 'Ученик' }));
    expect((await e.view(id)).noLessons).toContain('изучите');
    for (const x of [t, id]) { await e.api.assess(x, ['arm'], BY, true); await e.idle(); }
    expect((await e.view(id)).lessons).toEqual([]);
    expect((await e.view(id)).noLessons).toContain('не разрешено');
    await e.api.updateHero(t, { mayTeach: true });
    const lesson = (await e.view(id)).lessons[0]!;
    expect(lesson).toMatchObject({ check: 'Н7', teacherName: 'Учитель' });
    await e.lesson(id, lesson.key);
    const q = (await e.view(id)).quest!;
    expect(q.text).toContain('Образец из «Учитель»');
    expect(q.text).toContain('export const quiet');
    expect(q.lesson).toEqual({ teacher: t, check: 'Н7' });
  });
});

it('у каждой проверки один источник ответа', () => {
  for (const id of ['Б1', 'И1', 'К6', 'А2']) expect(KIT.get(id)!.by).toMatch(/program|model|trial/);
  expect(KIT.of('tst').filter((c) => c.by === 'trial' && !c.reads).map((c) => c.id)).toEqual(['К1', 'К6']);
});
