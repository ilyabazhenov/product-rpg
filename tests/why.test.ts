import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, HeroView } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { apply, trackRules } from '../src/app/apply.ts';
import { setUsage } from '../src/app/usage.ts';
import { OUTDATED } from '../src/core/change.ts';
import { EMPTY_USAGE } from '../src/core/usage.ts';
import { BY, APP, none, yes, no, clean, flaw, fake, engine, draft, closeAll, type Say } from './appWorld.ts';
import { commit, g, pptx, put, repo, tmp } from './helpers.ts';

const KIT = kitOf('app');
afterEach(closeAll);

describe('почему изменился уровень', () => {
  const study = async (e: Awaited<ReturnType<typeof engine>>, id: string): Promise<HeroView> => { await e.api.assess(id, ['ui'], BY, true); await e.idle(); return e.view(id); };
  const last = (h: HeroView): HeroView['changes'][number] => h.changes.at(-1)!;
  const saved = (dir: string, id: string): Hero => JSON.parse(readFileSync(join(dir, 'heroes', `${id}.json`), 'utf8')) as Hero;

  it('код не менялся, а исключение нашли впервые; правка рядом его не создала, новая — создала', async () => {
    let hunt: Say = () => ({});
    const f = fake(yes, { hunt: (id, n) => hunt(id, n) });
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    const one = await study(e, id);
    expect(last(one)).toEqual({ at: expect.any(String) as string, stat: 'ui', from: null, to: 10, note: 'Оценка', scale: 2, run: expect.any(String) as string });
    expect(one.answers['И8']!.base).toEqual({ [one.sources[0]!.id]: g(d, 'rev-parse', 'HEAD') });
    hunt = (id) => (id === 'И8' ? flaw(id) : {});
    commit(d, { 'src/sum.ts': `// заметка\n${APP['src/sum.ts']}` });
    expect(last(await study(e, id))).toMatchObject({ from: 10, to: 8, note: 'Оценка', code: 'touched', items: [{ check: 'И8', from: 'yes', to: 'no', cause: 'missed' }] });
    hunt = (id) => (id === 'И7' ? flaw(id, 'опасно', 'export const fresh') : id === 'И8' ? flaw(id) : {});
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const fresh = 1;\n` });
    expect(last(await study(e, id)).items).toEqual([{ check: 'И7', from: 'yes', to: 'no', cause: 'code' }]);
    // Ни слов модели, ни путей в истории нет, исполнителю и в задание причины не идут.
    expect(JSON.stringify((await e.view(id)).changes)).not.toMatch(/sum\.ts|Не защищено|export/);
    await e.show(id, 'И8');
    expect([...f.asks, ...f.hunts].map((x) => x.a.prompt).join('') + (await e.view(id)).quest!.text).not.toMatch(/missed|"cause"/);
  });

  it('давняя ошибка на слайде не приписывается правке: прежний слайд достаём из истории', async () => {
    const talk = (more: string) => pptx([{ title: 'Итог', text: ['Нужны 3 млн', 'Рынок растёт'] }, { title: more }]);
    const places = [{ file: 'talk.pptx.md', what: 'слайды' }];
    let hunt: Say = () => ({ places });
    const say: Say = (id) => ({ ...yes(id), evidence: [{ ...none, kind: 'quote', file: 'talk.pptx.md', line: 1, quote: 'Нужны 3 млн' }] });
    const e = await engine(fake(say, { hunt: (id, n) => hunt(id, n) }));
    const d = repo({ 'talk.pptx': talk('Раз') });
    const id = await e.api.addHero(draft(d, { type: 'deck' }));
    const study = async (): Promise<HeroView> => { await e.api.assess(id, ['ui'], BY, true); await e.idle(); return e.view(id); };
    await study();
    hunt = (x) => (x === 'И60' ? { ...flaw(x), flaws: [{ what: 'Мелко', harm: 'опасно', file: 'talk.pptx.md', line: 1, quote: 'Рынок растёт' }] } : { places });
    commit(d, { 'talk.pptx': talk('Два') });
    expect((await study()).changes.at(-1)).toMatchObject({ code: 'touched', items: [{ check: 'И60', cause: 'missed' }] });
  });

  it('оценка, задание, оценка на том же коммите: код прежний, решает второе мнение', async () => {
    let say: Say = no;
    const f = fake((id, n) => say(id, n));
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await study(e, id);
    await e.show(id, 'И8');
    await e.start(id);
    say = yes;
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 2;\n` });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect(last(await e.view(id))).toMatchObject({ from: 0, to: 1, note: 'Задание', code: 'touched', items: [{ check: 'И8', cause: 'code' }] });
    say = no;
    const asked = f.asks.length;
    const two = await study(e, id);
    expect(f.asks.slice(asked).map((x) => x.ids)).toContainEqual(['И8']);
    expect(two.answers['И8']!.second).toContain('подтвердило новый');
    expect(last(two)).toMatchObject({ from: 1, to: 0, code: 'same', items: [{ check: 'И8', from: 'yes', to: 'no', cause: 'again' }] });
  });

  it('файл менялся в стороне от процитированного: причина не в коде, решает второе мнение; правка вплотную — в коде', async () => {
    let say: Say = yes;
    const f = fake((id, n) => (id === 'И8' ? say(id, n) : yes(id)));
    const e = await engine(f);
    const far = Array.from({ length: 20 }, (_, i) => `// ${i}\n`).join('');
    const d = repo({ ...APP, 'src/sum.ts': `${APP['src/sum.ts']}${far}` });
    const id = await e.api.addHero(draft(d));
    await study(e, id);
    say = no;
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}${far}// правка в конце\n` });
    let asked = f.asks.length;
    const two = await study(e, id);
    expect(f.asks.slice(asked).map((x) => x.ids)).toContainEqual(['И8']);
    expect(two.answers['И8']!.second).toBe('Связанные места не менялись, но второе мнение подтвердило новый ответ');
    expect(last(two)).toMatchObject({ code: 'apart', items: [{ check: 'И8', from: 'yes', to: 'no', cause: 'again' }] });
    say = yes;
    commit(d, { 'src/sum.ts': `// вплотную\n${APP['src/sum.ts']}${far}` });
    asked = f.asks.length;
    const three = await study(e, id);
    expect(f.asks.slice(asked).map((x) => x.ids)).not.toContainEqual(['И8']);
    expect(last(three)).toMatchObject({ code: 'touched', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code' }] });
  });

  it('выдуманная цитата из изменившегося файла причиной не становится; сделанному заданию правка в файле — причина', async () => {
    let say: Say = yes;
    const f = fake((id, n) => (id === 'И8' ? say(id, n) : yes(id)));
    const e = await engine(f);
    const far = Array.from({ length: 20 }, (_, i) => `// ${i}\n`).join('');
    const d = repo({ ...APP, 'src/sum.ts': `${APP['src/sum.ts']}${far}` });
    const id = await e.api.addHero(draft(d));
    await study(e, id);
    say = (x) => ({ ...no(x), evidence: [...(no(x).evidence as unknown[]), { ...none, kind: 'quote', file: 'src/sum.ts', line: 9, quote: 'такого здесь нет' }] });
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}${far}// раз\n` });
    const two = await study(e, id);
    expect(two.answers['И8']!.evidence.map((x) => x.status)).toContain('failed');
    expect(last(two)).toMatchObject({ code: 'apart', items: [{ check: 'И8', from: 'yes', to: 'no', cause: 'again' }] });
    await e.show(id, 'И8');
    await e.start(id);
    say = yes;
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}${far}// раз\n// два\n` });
    await e.api.refreshHeroes();
    const asked = f.asks.length;
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect(f.asks.slice(asked).filter((x) => x.ids.includes('И8'))).toHaveLength(1);
    expect(last(await e.view(id))).toMatchObject({ note: 'Задание', code: 'touched', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code' }] });
  });

  it('путь героя: оценка — один шаг, задание без коммита — прогресс, откат его снимает; второй запуск ничего не дописывает', async () => {
    let say: Say = no;
    const f = fake((id, n) => say(id, n));
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui', 'sec', 'arc'], BY, true);
    await e.idle();
    const one = await e.view(id);
    expect(one.path).toMatchObject([{ from: null, to: one.level.level, note: 'Оценка' }]);
    expect(one.growth).toEqual({ sum: 0, days: 1, grewAt: null });
    await e.show(id, 'И8');
    await e.start(id);
    say = yes;
    put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 1;\n` });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    const two = await e.view(id);
    expect(two.path.at(-1)).toMatchObject({ from: one.level.level, to: two.level.level, note: 'Задание', title: two.quest!.plan.title, items: [{ check: 'И8', own: true }] });
    expect(two.growth.sum).toBe(two.level.level! - one.level.level!);
    expect(two.growth.sum).toBeGreaterThan(0);
    // Ни путей, ни слов модели на пути нет.
    expect(JSON.stringify(two.path)).not.toMatch(/sum\.ts|Есть И|export/);
    put(d, { 'src/sum.ts': APP['src/sum.ts'] });
    say = (x) => (x === 'И8' ? no(x) : yes(x));
    const three = await study(e, id);
    expect(three.answers['И8']!.verdict).toBe('no');
    expect(three.growth.sum).toBe(0);
    await e.close();
    const again = await engine(fake(yes), e.dir);
    expect((await again.view(id)).path).toEqual(three.path);
  });

  it('старый файл начинает путь с нынешнего уровня; испорченный шаг и неизвестный облик героя не прячут', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    const { level } = (await study(e, id)).level;
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const { path: _, ...old } = saved(e.dir, id);
    writeFileSync(file, JSON.stringify(old));
    const two = await engine(fake(yes), e.dir);
    const start = (await two.view(id)).path;
    expect(start).toMatchObject([{ from: null, to: level, items: [] }]);
    await two.close();
    expect(saved(e.dir, id).path).toEqual(start);
    writeFileSync(file, JSON.stringify({ ...old, beast: 'дракон', hue: 7, path: [{ at: 'x' }, ...start] }));
    const three = await engine(fake(yes), e.dir);
    expect(await three.view(id)).toMatchObject({ path: start, beast: 'owl', hue: 'blue' });
    await three.close();
    writeFileSync(file, JSON.stringify({ ...old, path: 'не список' }));
    expect((await (await engine(fake(yes), e.dir)).view(id)).path).toMatchObject([{ to: level }]);
  });

  it('незакоммиченное, старый ответ и убранный источник: о коде молчим', async () => {
    let say: Say = no;
    const e = await engine(fake((id, n) => say(id, n)));
    const [d, extra] = [repo(APP), repo(APP)];
    const id = await e.api.addHero(draft(d));
    await study(e, id);
    await e.show(id, 'И8');
    await e.start(id);
    say = yes;
    put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 1;\n` });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).answers['И8']!.base).toBeNull();
    // Правку откатили: коммит прежний, но ответ был дан не по нему.
    put(d, { 'src/sum.ts': APP['src/sum.ts'] });
    say = no;
    const back = last(await study(e, id));
    expect(back).toMatchObject({ from: 1, to: 0, items: [{ check: 'И8', cause: 'unsure' }] });
    expect(back.code).toBeUndefined();

    await e.api.addSource(id, { id: 'y', kind: 'folder', path: extra, remote: null });
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    const two = await e.view(id);
    await e.api.removeSource(id, two.sources[1]!.id);
    say = yes;
    const gone = last(await study(e, id));
    expect(gone.to).toBe(10);
    expect(gone.code).toBeUndefined();
  });

  it('старый герой: прежний коммит берём у характеристики, но не для ответа задания; чужая строка в git не уходит', async () => {
    let say: Say = yes;
    const f = fake((id, n) => say(id, n));
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await study(e, id);
    await e.close();
    const h = saved(e.dir, id);
    const at = '2026-01-01T10:00:00.000Z';
    for (const a of Object.values(h.answers)) delete a.base;
    h.answers['И2']!.at = at;
    h.answers['И3']!.base = { [h.sources[0]!.id]: '--output=x' };
    h.runs.push({ ...h.runs[0]!, reason: 'recheck', at, ms: 10 });
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    say = no;
    const again = await engine(f, e.dir);
    const asked = f.asks.length;
    const v = await study(again, id);
    const doubted = f.asks.slice(asked).at(-1)!.ids;
    expect(doubted).toContain('И8');
    expect(doubted).not.toContain('И2');
    expect(doubted).not.toContain('И3');
    expect(last(v).code).toBeUndefined();
    expect(last(v).items!.find((x) => x.check === 'И2')!.cause).toBe('unsure');
  });

  it('«Не согласен», возврат и форма попадают в историю', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await study(e, id);
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть в меню');
    expect(last(await e.view(id))).toMatchObject({ from: 0, to: 1, note: 'Ваш ответ', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'said' }] });
    await e.api.undispute(id, 'И8');
    expect(last(await e.view(id))).toMatchObject({ from: 1, to: 0, items: [{ cause: 'said' }] });
    await e.api.assess(id, ['use'], BY, true);
    await e.idle();
    await e.api.saveUsage(id, { ...EMPTY_USAGE, active: 50, paid: 5, started: 20, returned: 15, from: 'Опрос', at: new Date().toISOString().slice(0, 10) });
    const form = last(await e.view(id));
    expect(form).toMatchObject({ stat: 'use', note: 'С ваших слов' });
    expect(new Set(form.items!.map((x) => x.cause))).toEqual(new Set(['form']));
    expect(form.code).toBeUndefined();
  });

  it('правка в файле, который считает программа, — «изменились файлы», а не «новые данные»', async () => {
    const e = await engine(fake(yes));
    const d = repo({ ...APP, 'CLAUDE.md': `${APP['CLAUDE.md']}${'- правило\n'.repeat(300)}` });
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['agt'], BY, true);
    await e.idle();
    await e.show(id, 'Г1');
    await e.start(id);
    commit(d, { 'CLAUDE.md': APP['CLAUDE.md'] });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect(last(await e.view(id))).toMatchObject({ stat: 'agt', note: 'Задание', code: 'touched', items: [{ check: 'Г1', from: 'no', to: 'yes', cause: 'code' }] });
  });

  it('рядом с известной мелочью появилась дыра — «изменились файлы»; без git причину не выдумываем', async () => {
    const mild = { what: 'мелочь', harm: 'неопасно', file: 'src/sum.ts', line: 2, quote: 'export const quiet' };
    const bad = { what: 'дыра', harm: 'опасно', file: 'src/sum.ts', line: 3, quote: 'export const fresh' };
    for (const git of [true, false]) {
      let flaws = [mild];
      const e = await engine(fake(yes, { hunt: (id) => (['И7', 'И8'].includes(id) ? { ...clean(id), outcome: 'нашёл', flaws } : {}) }));
      const d = git ? repo(APP) : tmp();
      put(d, APP);
      const id = await e.api.addHero(draft(d));
      expect((await study(e, id)).answers['И8']!.verdict).toBe('almost');
      flaws = [mild, bad];
      put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const fresh = 1;\n` });
      if (git) commit(d, {});
      const row = last(await study(e, id));
      expect(row.items!.map((x) => [x.check, x.cause])).toEqual([['И7', git ? 'code' : 'unsure'], ['И8', git ? 'code' : 'unsure']]);
      expect(row.code).toBe(git ? 'touched' : undefined);
    }
  });

  it('чистый коммит в рабочей копии сравнивается и до слияния', async () => {
    let say: Say = no;
    const e = await engine(fake((id, n) => say(id, n)));
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await study(e, id);
    const w = `${d}-wt`;
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    await e.show(id, 'И8');
    await e.start(id);
    commit(w, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 2;\n` });
    say = yes;
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works.find((x) => x.kind === 'worktree')!.path, null, false);
    await e.idle();
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', uncommitted: true });
    say = no;
    expect(last(await study(e, id))).toMatchObject({ from: 1, to: 0, code: 'touched', items: [{ check: 'И8', cause: 'code' }] });
  });

  it('одно задание сдвинуло две характеристики: у каждой своя запись, причина и свой код', () => {
    const a = (id: string, verdict: 'yes' | 'no'): Hero['answers'][string] => ({ id, verdict, why: '', evidence: [{ kind: 'quote', file: 'a.ts', status: 'verified' }], judge: { by: 'model', runner: 'claude', model: 'm', effort: 'high' }, at: '', checkVersion: 1 });
    const h = { type: 'app', stage: 'all', answers: Object.fromEntries([...KIT.of('sec'), ...KIT.of('stk')].map((c) => [c.id, a(c.id, 'no')])), changes: [], tasks: [], path: [], scenes: [], unreleased: false } as unknown as Hero;
    apply(h, [a('Б2', 'yes'), a('Т1', 'yes')], { scene: true, note: 'Задание', title: 'Обновить', quest: true, seen: new Map([['Б2', { changed: ['a.ts'], old: true }], ['Т1', { changed: [], old: true }]]) });
    expect(h.changes).toMatchObject([
      { stat: 'sec', from: 0, to: 1, code: 'touched', items: [{ check: 'Б2', cause: 'code' }] },
      { stat: 'stk', from: 0, to: 3, code: 'same', items: [{ check: 'Т1', cause: 'again' }] },
    ]);
    expect(h.scenes.map((x) => x.stat)).toEqual(['sec', 'stk']);
  });

  it('задание доказало то, с чем пользователь спорил', async () => {
    const e = await engine(fake(yes));
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await study(e, id);
    await e.api.dispute(id, 'И8', 'no', 'Не отменяется');
    await e.show(id, 'И8');
    await e.start(id);
    commit(d, { 'src/undo.ts': 'export const undo = 2;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).changes.slice(-2)).toMatchObject([{ to: 8, items: [{ cause: 'said' }] }, { from: 8, to: 10, note: 'Задание', items: [{ check: 'И8', cause: 'proved' }] }]);
  });

  it('сломанный прежний ответ оценку не срывает', async () => {
    let hunt: Say = () => ({});
    const f = fake(yes, { hunt: (id, n) => hunt(id, n) });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await study(e, id);
    await e.close();
    const h = saved(e.dir, id);
    delete (h.answers['И8']!.probe as { flaws?: unknown }).flaws;
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    hunt = (k) => (k === 'И8' ? flaw(k) : {});
    const two = await engine(f, e.dir);
    const v = await study(two, id);
    expect(v.answers['И8']!.verdict).toBe('no');
    expect(last(v)).toMatchObject({ from: 10, to: 8 });
  });

  it('форма не стирает запись о смене условий, поздний пересчёт с ней не склеивается', () => {
    const at = new Date().toISOString();
    const a = (id: string, why = ''): Hero['answers'][string] => ({ id, verdict: why ? 'unknown' : 'yes', why, evidence: [], judge: { by: 'program' }, at, checkVersion: 1 });
    const make = (): Hero => ({ type: 'app', stage: 'all', answers: Object.fromEntries(KIT.of('use').filter((c) => c.by !== 'owner').map((c) => [c.id, c.id === 'Ц7' ? { ...a(c.id), verdict: 'no' } : a(c.id)])), usage: null, changes: [], tasks: [], path: [], scenes: [], unreleased: false }) as unknown as Hero;
    const part = { ...EMPTY_USAGE, started: 20, returned: 15, from: 'Опрос', at: at.slice(0, 10) };
    const h = make();
    setUsage(h, part);
    h.changes = [];
    trackRules(h, () => { h.answers['Ц1'] = a('Ц1', OUTDATED); });
    const row = h.changes[0]!;
    setUsage(h, { ...part, active: 50 });
    expect(h.changes).toMatchObject([row, { note: 'С ваших слов', items: [{ check: 'Ц4', cause: 'form' }] }]);
    const late = make();
    setUsage(late, part);
    late.changes = [];
    trackRules(late, () => { late.answers['Ц1'] = a('Ц1', OUTDATED); });
    late.changes[0]!.at = new Date(Date.now() - 86_400_000).toISOString();
    apply(late, [a('Ц1')], { scene: false, note: 'Пересчёт', title: '', rejoin: true });
    expect(late.changes).toHaveLength(2);
  });

  it('условия сменились при запуске: запись есть и не двоится, испорченная история герою не мешает', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await study(e, id);
    await e.close();
    const h = saved(e.dir, id);
    h.answers['И2']!.checkVersion = 0;
    h.changes.push({ at: 'x', stat: 'ui', from: 3, to: 7, note: 'Старая', items: 'мусор' as never }, 5 as never);
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const two = await engine(fake(yes), e.dir);
    const v = await two.view(id);
    expect(v.changes).toHaveLength(3);
    expect(v.changes[1]).toEqual({ at: 'x', stat: 'ui', from: 3, to: 7, note: 'Старая' });
    // Непроверенное уровень не роняет: он снова считается по остальным.
    expect(last(v)).toMatchObject({ from: 7, to: 10, note: 'Новые условия', items: [{ check: 'И2', from: 'yes', to: 'unknown', cause: 'rules' }] });
    await two.close();
    expect((await (await engine(fake(yes), e.dir)).view(id)).changes).toHaveLength(3);
  });

  it('проверку убрали: ответ уходит, начатое задание остаётся с тем, что есть, пустое — уходит', async () => {
    const e = await engine(fake(yes));
    const [one, two] = [await e.api.addHero(draft(repo(APP))), await e.api.addHero(draft(repo(APP)))];
    for (const id of [one, two]) { await study(e, id); await e.api.dispute(id, 'И8', 'no', 'x'); await e.show(id, 'И8'); await e.start(id); }
    await e.close();
    for (const [id, checks] of [[one, ['И999', 'И8']], [two, ['И999']]] as const) {
      const h = saved(e.dir, id);
      h.answers['И999'] = { ...h.answers['И2']!, id: 'И999' };
      h.tasks[0]!.plan.checks = [...checks];
      put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    }
    const next = await engine(fake(yes), e.dir);
    const [a, b] = [await next.view(one), await next.view(two)];
    expect([a.answers['И999'], a.quest!.plan.checks, b.answers['И999'], b.tasks]).toEqual([undefined, ['И8'], undefined, []]);
  });

  it('набор проверок стал короче: в истории уровень, который видели, и причина; задание узнаётся по новому ключу; из удалённых герой возвращается таким же', async () => {
    const e = await engine(fake(yes));
    const [id, gone] = [await e.api.addHero(draft(repo(APP))), await e.api.addHero(draft(repo(APP)))];
    for (const x of [id, gone]) { await study(e, x); await e.api.dispute(x, 'И8', 'no', 'x'); await e.show(x, 'И8'); await e.start(x); }
    await e.api.removeHero(gone);
    await e.close();
    const old = (path: string): number => {
      const h = JSON.parse(readFileSync(path, 'utf8')) as Hero;
      for (const n of ['И901', 'И902', 'И903', 'И904']) h.answers[n] = { ...h.answers['И2']!, id: n, verdict: 'no' };
      h.tasks[0]!.plan = { ...h.tasks[0]!.plan, key: 'И8+И901', checks: ['И8', 'И901'], title: 'Прежнее' };
      const shown = h.changes.at(-1)!.to! - 2;
      h.changes.push({ ...h.changes.at(-1)!, to: shown });
      writeFileSync(path, JSON.stringify(h));
      return shown;
    };
    const shown = old(join(e.dir, 'heroes', `${id}.json`));
    old(join(e.dir, 'removed', `${gone}.json`));
    const next = await engine(fake(yes), e.dir);
    await next.api.restoreHero(gone);
    for (const x of [id, gone]) {
      const h = await next.view(x);
      expect(last(h)).toMatchObject({ from: shown, to: h.level.stats.ui.level, note: 'Новые условия', items: ['И901', 'И902', 'И903', 'И904'].map((check) => ({ check, from: 'no', to: 'na', cause: 'cut' })) });
      expect(h.quest!.plan).toMatchObject({ key: 'И8', checks: ['И8'], title: h.quests.find((q) => q.key === 'И8')!.title });
      expect(h.answers['И901']).toBeUndefined();
    }
  });

  it('пересчёт после смены условий: провала, которого человек не видел, в истории нет', () => {
    const at = new Date().toISOString();
    const a = (id: string, verdict: 'yes' | 'no' | 'unknown', why = ''): Hero['answers'][string] => ({ id, verdict, why, evidence: [], judge: { by: 'program' }, at, checkVersion: 2 });
    const h = { type: 'app', stage: 'all', answers: Object.fromEntries(KIT.of('stk').map((c) => [c.id, a(c.id, c.id === 'Т6' ? 'no' : 'yes')])), changes: [], tasks: [], path: [], scenes: [], unreleased: false } as unknown as Hero;
    const outdated = (): void => { h.answers['Т2'] = a('Т2', 'unknown', OUTDATED); h.answers['Т4'] = a('Т4', 'unknown', OUTDATED); };
    trackRules(h, outdated);
    expect(h.changes).toMatchObject([{ from: 6, to: 5 }]);
    apply(h, [a('Т2', 'yes'), a('Т4', 'no')], { scene: false, note: 'Пересчёт', title: '', rejoin: true });
    expect(h.changes).toMatchObject([{ from: 6, to: 5, note: 'Пересчёт', items: [{ check: 'Т4', from: 'yes', to: 'no', cause: 'rules' }] }]);
    trackRules(h, outdated);
    apply(h, [a('Т2', 'yes'), a('Т4', 'no')], { scene: false, note: 'Пересчёт', title: '', rejoin: true });
    expect(h.changes).toHaveLength(1);
  });
});
