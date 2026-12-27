import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Draft, Hero, HeroView, StatProgress } from '../src/contract/state.ts';
import { createEngine, type Engine } from '../src/app/engine.ts';
import { kitOf } from '../src/core/checks.ts';
import { lastJudge } from '../src/app/tasks.ts';
import { recount } from '../src/app/usage.ts';
import { EMPTY_USAGE, type Usage } from '../src/core/usage.ts';
import { createApi } from '../src/runners/api.ts';
import { NO_LOOKS, RunnerError } from '../src/runners/types.ts';
import { still, programs, open, BY, APP, none, yes, inWords, no, clean, flaw, fake, noGithub, engine, draft, until, print, closeAll, type Fake } from './appWorld.ts';
import { fakeApi, results } from './fakeApi.ts';
import { commit, put, repo } from './helpers.ts';

const KIT = kitOf('app');
afterEach(closeAll);

describe('оценка', () => {
  it('без согласия не начинается; проходит, проект не меняется, снимок убран', async () => {
    const d = repo(APP);
    put(d, { '.env': 'KEY=1', 'черновик.txt': 'x' });
    const was = print(d);
    const f = fake((id) => (id === 'И8' ? no(id) : yes(id)));
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await expect(e.api.assess(id, ['ui'], BY, false)).rejects.toThrow('прочитает');
    await e.api.assess(id, ['ui', 'sec', 'rel', 'stk', 'tst'], BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(h.left).toBeNull();
    expect(h.assessedAt).not.toBeNull();
    expect(h.unreleased).toBe(true);
    expect(h.summaries.ui).toBe('Коротко о главном');
    expect(h.answers['И8']).toMatchObject({ verdict: 'no', judge: { by: 'model', model: 'claude-opus-5-5', effort: 'high' } });
    expect(h.level.wounds).toContain('И8');
    expect(h.level.stats.tst.level).toBeNull();
    // Живой прогон цитатой кода не доказывается: после повтора — «неизвестно».
    expect(h.answers['И1']!.verdict).toBe('unknown');
    expect(h.answers['Б1']).toMatchObject({ verdict: 'yes', judge: { by: 'program' } });
    expect(h.answers['Т4']).toMatchObject({ judge: { by: 'program' }, verdict: 'na' });
    expect(f.asks.some((x) => x.ids.includes('Б1'))).toBe(false);
    expect(h.runs.at(-1)).toMatchObject({ reason: 'assess', usd: expect.any(Number) as number });
    const paid = h.runs.at(-1)!;
    expect([paid.turns, paid.cached]).toEqual([paid.input / 5, (paid.input * 4) / 10]);
    expect(h.scenes).toEqual([]);
    expect(print(d)).toBe(was);
    expect(readdirSync(join(e.dir, 'snapshots'))).toEqual([]);
    for (const x of f.asks) expect(x.a.dir.startsWith(join(e.dir, 'snapshots'))).toBe(true);
  });
  it('лимит посреди оценки: готовое осталось, остальное можно продолжить', async () => {
    let limited = true;
    const f = fake(no, { fail: (ids) => { if (limited && ids[0]!.startsWith('Р')) throw new RunnerError('limit', 'Лимит исчерпан', 'до 18:00'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui', 'rel'], BY, true);
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['rel'], why: 'Лимит исчерпан', until: 'до 18:00' });
    expect((await e.view(id)).level.stats.ui.level).toBe(0);
    limited = false;
    await e.api.resume(id, null);
    await e.idle();
    expect((await e.view(id)).left).toBeNull();
    expect((await e.view(id)).level.stats.rel.level).toBe(0);
  });
  it('сеть упала на повторе: прежний уровень остаётся, характеристику можно продолжить', async () => {
    let broken = false;
    const f = fake((id) => (broken ? { id: 'чужая' } : yes(id)), { fail: (_, n) => { if (broken && n > 2) throw new RunnerError('failed', 'Нет сети'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['arc'], BY, true);
    await e.idle();
    const was = (await e.view(id)).level.stats.arc;
    f.asks.push({ ids: [], a: f.asks[0]!.a });
    while (f.asks.length > 1) f.asks.pop();
    broken = true;
    await e.api.assess(id, ['arc'], BY, true);
    await e.idle();
    expect((await e.view(id)).level.stats.arc).toEqual(was);
    expect((await e.view(id)).left).toMatchObject({ stats: ['arc'] });
  });
  it('найденный секрет не попадает ни в данные героя, ни в задание', async () => {
    const key = ['sk', 'ant', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('-');
    const d = repo({ ...APP, 'src/key.ts': `export const key = '${key}';\n` });
    const e = await engine(fake((id) => ({ ...no(id), why: `Ключ ${key} лежит в коде`, evidence: [{ ...none, kind: 'quote', file: 'src/key.ts', line: 1, quote: `export const key = '${key}'` }] })));
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.show(id, 'И8');
    const h = await e.view(id);
    expect(h.answers['И8']!.why).toContain('скрыт');
    expect(JSON.stringify(h)).not.toContain(key);
    expect(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')).not.toContain(key);
  });
  it('источник с чужим номером не удаляется, новый источник требует нового согласия, нечитаемый герой виден', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.addSource(id, { id: 'y', kind: 'folder', path: repo(APP), remote: null });
    expect((await e.view(id)).readers).toEqual([]);
    await expect(e.api.removeSource(id, '../../heroes')).rejects.toThrow('Такого источника');
    expect((await e.view(id)).sources).toHaveLength(2);
    await e.close();
    put(e.dir, { 'heroes/aaaaaaaa-1.json': '{битый', 'heroes/bbbbbbbb-1.json': JSON.stringify({ id: 'bbbbbbbb-1', version: 99, name: 'Из будущего', sources: [], answers: {} }) });
    const again = await engine(fake(no), e.dir);
    expect((await again.api.state()).problems).toHaveLength(2);
    expect((await again.api.state()).heroes).toHaveLength(1);
  });
  it('остановка и закрытие посреди оценки', async () => {
    const e = await engine(fake(no, { wait: () => new Promise((r) => setTimeout(r, 150)) }));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui', 'sp'], BY, true);
    await expect(e.api.assess(id, ['ui'], BY, true)).rejects.toThrow('занят');
    await e.api.stop((await e.api.state()).jobs[0]!.id);
    await e.idle();
    expect((await e.view(id)).left).toMatchObject({ stats: ['ui', 'sp'], why: 'Вы остановили оценку' });
  });
  it('ход: зачем смотрит, без ключей и в одну строку; в поиске исключений шаги настоящие, в героя слова не попадают', async () => {
    const key = `sk-ant-api03-${'a1B2c3D4'.repeat(12)}`; // leak-ok
    const f = fake(yes);
    const ask = f.ask.bind(f);
    const seen: Partial<StatProgress>[] = [];
    const e = await engine(f);
    const now = async (): Promise<void> => { const { step, why, mode } = (await e.api.state()).jobs[0]!.stats[0]!; seen.push({ step, why, mode }); };
    f.ask = async (a) => {
      await now();
      a.onStep?.('src/sum.ts', `проверяет\n\u202e сумму ${key.slice(0, 20)}\u200b${key.slice(20)}`);
      await now();
      a.onStep?.('ищет по коду', `${'я'.repeat(100)} ${key}`);
      await now();
      a.onStep?.('src/sum.ts');
      await now();
      return ask(a);
    };
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    const live = (await e.api.state()).jobs[0]!;
    await e.idle();
    // Ответ и повтор, если он был, идут до поиска исключений.
    const hunt = seen.slice(-4);
    expect(seen[0]).toMatchObject({ why: null, mode: null });
    expect(seen[1]!.step).toBe('src/sum.ts');
    expect(seen[1]!.why).toMatch(/^проверяет сумму \[.*скрыт/);
    expect(seen[2]!.why!.length).toBeLessThanOrEqual(120);
    expect(seen[3]).toEqual({ step: 'src/sum.ts', why: null, mode: null });
    expect(hunt[0]).toEqual({ step: null, why: null, mode: 'hunt' });
    expect(hunt[1]).toMatchObject({ step: 'src/sum.ts', why: seen[1]!.why, mode: 'hunt' });
    expect(JSON.stringify(seen)).not.toContain('sk-ant');
    expect(live.stats[0]).toMatchObject({ state: 'done', step: null, why: null, mode: null, steps: (seen.length / 4) * 3 });
    expect(JSON.stringify(await e.view(id))).not.toContain('проверяет сумму');
  });
  it('ход: шаги и время у каждой характеристики, остановка — не сбой', async () => {
    const f = fake(no);
    const ask = f.ask.bind(f);
    let n = 0;
    f.ask = async (a) => {
      const mine = n += 1;
      a.onStep?.('src/sum.ts');
      a.onStep?.('x'.repeat(5_000));
      // Первый вопрос отвечен, остальные ждут остановки.
      if (mine > 1 && !a.signal!.aborted) await new Promise((r) => a.signal!.addEventListener('abort', r));
      return ask(a);
    };
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui', 'sp', 'sec', 'arm', 'rel'], BY, true);
    const stats = async (): Promise<StatProgress[]> => (await e.api.state()).jobs[0]!.stats;
    // «Читает» ставится раньше вопроса: ждём, пока все трое его зададут.
    await until(async () => { const now = await stats(); return now.filter((s) => s.state === 'running' && s.steps === 2).length === 3 && now.some((s) => s.state === 'done'); });
    const now = structuredClone(await stats());
    const at = (state: StatProgress['state']): StatProgress => now.find((s) => s.state === state)!;
    expect(at('running')).toMatchObject({ steps: 2, endedAt: null });
    expect(at('running').startedAt).not.toBeNull();
    expect(at('running').step).toHaveLength(300);
    expect(at('done').endedAt! >= at('done').startedAt!).toBe(true);
    expect(at('waiting')).toMatchObject({ steps: 0, startedAt: null, endedAt: null });
    const live = (await e.api.state()).jobs[0]!;
    await e.api.stop(live.id);
    await e.idle();
    expect(live.stats.map((s) => s.state)).not.toContain('failed');
    const run = (await e.view(id)).runs.at(-1)!;
    expect([run.stats.length, run.asked]).toEqual([1, 5]);
  });
  it('расход пропавшей работы записан, но судьёй такой запуск не становится', async () => {
    const f = fake(no);
    const ask = f.ask.bind(f);
    let broken = false;
    f.ask = async (a) => {
      if (!broken) return ask(a);
      throw Object.assign(new RunnerError('failed', 'Обрыв связи'), { usage: { input: 70, output: 7, usd: null, turns: 3, cached: 60 } });
    };
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    broken = true;
    await e.api.assess(id, ['ui'], { ...BY, model: 'sonnet' }, true);
    await e.idle();
    let h = await e.view(id);
    expect(h.left).toMatchObject({ stats: ['ui'], why: 'Обрыв связи' });
    expect(h.runs.at(-1)).toMatchObject({ reason: 'assess', stats: [], asked: 1, input: 70, output: 7, usd: null, turns: 3, cached: 60 });
    expect(lastJudge(h)).toEqual(BY);
    // Перепроверка сорвалась: ответа нет, расход есть.
    await e.show(id, 'И8');
    await e.start(id);
    put(d, { 'src/extra.ts': 'export const undo = 1;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    h = await e.view(id);
    expect(h.quest!.reason).toBe('Обрыв связи');
    expect(h.runs.at(-1)).toMatchObject({ reason: 'recheck', stats: [], input: 70, end: { how: 'failed', why: 'Обрыв связи' } });
    // Исполнитель о расходе не сказал, но запуск был: история его помнит.
    f.ask = async () => { throw new RunnerError('failed', 'Обрыв связи'); };
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).runs.at(-1)).toMatchObject({ reason: 'assess', stats: [], input: 0, end: { how: 'failed', why: 'Обрыв связи' } });
    expect(lastJudge(await e.view(id))).toEqual(BY);
  });
  it('расход разложен по видам разговоров, сумма сходится и после сбоя', async () => {
    const d = repo(APP);
    let round = 1;
    const wrong = (id: string): Record<string, unknown> => ({ ...yes(id), evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'такой строки нет' }] });
    const f = fake((id, n) => {
      if (id === 'И1' && n === 1) return wrong(id);
      if (id === 'И2') return round === 1 ? yes(id) : no(id);
      return id === 'И8' ? yes(id) : no(id);
    }, { hunt: (id, n) => (id === 'И8' && n === 1 ? { outcome: 'не успел' } : {}) });
    const ask = f.ask.bind(f);
    let lost = false;
    f.ask = async (a) => {
      if (lost && a.kind === 'hunt') throw Object.assign(new RunnerError('failed', 'Обрыв связи'), { usage: { input: 70, output: 7, usd: null, turns: 3, cached: 60 }, opening: { input: 20, cached: 5, listed: true } });
      return { ...await ask(a), opening: { input: 5, cached: 1, listed: a.kind === 'answer' }, looks: { ...NO_LOOKS, searches: 2, around: 1, reads: 3, places: 7, lines: 40, again: 10 } };
    };
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    const last = async () => { await e.api.assess(id, ['ui'], BY, true); await e.idle(); return (await e.view(id)).runs.at(-1)!; };
    const summed = (r: Awaited<ReturnType<typeof last>>): void => {
      const all = Object.values(r.kinds!);
      for (const k of ['input', 'output', 'turns', 'cached'] as const) expect(all.reduce((n, x) => n + x[k]!, 0), k).toBe(r[k]);
    };
    const one = await last();
    const once = { asks: 1, input: 10, output: 5, turns: 2, cached: 4 };
    expect(one.kinds).toMatchObject({ answer: { ...once, first: { asks: 1, input: 5, cached: 1 }, listed: 1, looks: { searches: 2, around: 1, named: 0, reads: 3, places: 7, lines: 40, again: 10 } }, retry: { ...once, listed: 0 }, hunt: once, 'hunt-retry': once });
    expect(one.kinds).not.toHaveProperty('second');
    summed(one);
    round = 2;
    lost = true;
    commit(d, { 'README.md': 'x' });
    const two = await last();
    expect(two.kinds).toMatchObject({ answer: once, second: once, hunt: { asks: 1, input: 70, first: { asks: 1, input: 20, cached: 5 }, listed: 1 } });
    summed(two);
  });
  it('сразу столько вопросов, сколько держит исполнитель, без его слова — три', async () => {
    for (const [atOnce, want] of [[undefined, 3], [11, 11]] as const) {
      // Длинные характеристики идут частями: разговоров больше одиннадцати, лишние ждут.
      let now = 0;
      let most = 0;
      const f = fake(no, { wait: async () => { now += 1; most = Math.max(most, now); for (let i = 0; i < 100 && most < want; i += 1) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 200)); now -= 1; } });
      const e = await engine(atOnce ? { ...f, atOnce } : f);
      const id = await e.api.addHero(draft(repo(APP)));
      await e.api.assess(id, ['ui', 'sp', 'sec', 'arm', 'rel', 'arc', 'stk', 'agt', 'prt', 'ai'], BY, true);
      await e.idle();
      expect(most).toBe(want);
      expect((await e.view(id)).left).toBeNull();
    }
  });
  it('без файла правил о нём не спрашивают; без чатов «ошибок нет» не засчитывается', async () => {
    const claude = fake((id) => (id === 'Н10' ? { ...no(id), verdict: 'да' } : yes(id)));
    const study = async (sources: Draft['sources'], chats: boolean): Promise<HeroView> => {
      const e = await engine(claude);
      const id = await e.api.addHero(draft('', { sources }));
      await e.api.updateHero(id, { chats });
      claude.asks.length = 0;
      await e.api.assess(id, ['agt', 'arm'], BY, true);
      await e.idle();
      return e.view(id);
    };
    const src = (path: string, id = 'x'): Draft['sources'][number] => ({ id, kind: 'folder', path, remote: null });
    const bare = repo({ 'src/sum.ts': APP['src/sum.ts'] });
    const one = await study([src(bare)], false);
    for (const id of ['Г1', 'Г4']) expect([id, one.answers[id]!.verdict, one.answers[id]!.judge.by]).toEqual([id, 'no', 'program']);
    expect(claude.asks.flatMap((a) => a.ids)).not.toContain('Г4');
    expect(one.answers['Н10']).toMatchObject({ verdict: 'unknown', why: expect.stringContaining('Чаты о продукте') as string });
    // Правила лежат в одном источнике из двух: решает исполнитель. Чаты разрешены — «да» остаётся.
    const two = await study([src(bare, 'a'), src(repo(APP), 'b')], true);
    expect(claude.asks.flatMap((a) => a.ids)).toEqual(expect.arrayContaining(['Г4']));
    expect(two.answers['Н10']!.verdict).toBe('yes');
    expect(two.answers['Г1']).toMatchObject({ verdict: 'yes', judge: { by: 'program' } });
  });
  it('«ИИ»: модели нет — отвечает программа; модель найдена — «модели нет» не принимается', async () => {
    const gone = (id: string): Record<string, unknown> => ({ ...no(id), verdict: 'не подходит', why: 'Модели нет' });
    const study = async (files: Record<string, string>, more: Record<string, string> | null = null): Promise<{ h: HeroView; f: Fake }> => {
      const f = fake(gone);
      const e = await engine(f);
      const src = (path: string, id: string): Draft['sources'][number] => ({ id, kind: 'folder', path, remote: null });
      const id = await e.api.addHero(draft('', { sources: [src(repo(files), 'a'), ...(more ? [src(repo(more), 'b')] : [])] }));
      await e.api.assess(id, ['ai'], BY, true);
      await e.idle();
      return { h: await e.view(id), f };
    };
    const bare = await study(APP);
    expect(bare.f.asks).toHaveLength(0);
    expect(KIT.of('ai').map((c) => [bare.h.answers[c.id]!.verdict, bare.h.answers[c.id]!.judge.by])).toEqual(KIT.of('ai').map(() => ['na', 'program']));
    expect(bare.h.level.stats.ai).toMatchObject({ level: null, na: true });
    // Похожее слово: решает исполнитель, и ранение словами «искал и не нашёл» не снять.
    const maybe = await study({ ...APP, 'src/ask.ts': "export const prompt = 'Введите имя';\n" });
    expect(maybe.h.answers['М1']).toMatchObject({ verdict: 'na', judge: { by: 'model' } });
    expect(maybe.h.answers['М3']!.verdict).toBe('unknown');
    const LIB = { 'package.json': '{"name":"ai","dependencies":{"openai":"^6.0.0"}}', 'scripts/ask.ts': 'export const a = 1;\n' };
    for (const x of [await study({ ...APP, ...LIB }), await study(APP, LIB)]) {
      expect(x.f.asks[0]!.a.prompt).not.toContain('Продукт не обращается к модели');
      for (const id of ['М1', 'М6', 'М8']) expect([id, x.h.answers[id]!.verdict, x.h.answers[id]!.why]).toEqual([id, 'unknown', expect.stringContaining('подходит всем')]);
    }
  });
  it('«Польза»: числа владельца считает программа и никуда не отправляет', async () => {
    const MARK = 'МЕТКА-ВЛАДЕЛЬЦА-7431';
    const f = fake((id) => (id === 'Ц7' ? no(id) : yes(id)));
    const seen: string[] = [];
    const deep = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? deep(join(at, x.name)) : x.isFile() ? [readFileSync(join(at, x.name), 'utf8')] : []));
    const spy: Fake = { ...f, ask: (a) => { seen.push(a.system, a.prompt, ...deep(a.dir)); return f.ask(a); } };
    const e = await engine(spy);
    const id = await e.api.addHero(draft(repo(APP)));
    const day = new Date().toLocaleDateString('sv-SE');
    const form: Usage = { ...EMPTY_USAGE, active: 7431, paid: 1, started: 20, returned: 10, at: day, from: MARK };
    for (const bad of [{ ...form, active: -1 }, { ...form, returned: 21 }, { ...form, at: '2999-01-01' }, { ...form, from: 'я'.repeat(201) }, { own: true }]) await expect(e.api.saveUsage(id, bad as Usage)).rejects.toThrow();
    expect((await e.view(id)).usage).toBeNull();
    await e.api.saveUsage(id, form);
    expect((await e.view(id)).level).toMatchObject({ level: null, stats: { use: { level: null } } });
    await e.api.assess(id, ['use', 'rel'], BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(f.asks.filter((x) => x.ids.includes('Ц1'))[0]!.ids).toEqual(['Ц1', 'Ц7', 'Ц11']);
    // Оценка узнала, что версия не выходила: пользоваться нечем.
    expect(h.unreleased).toBe(true);
    expect(['Ц4', 'Ц9'].map((k) => [h.answers[k]!.verdict, h.answers[k]!.judge.by])).toEqual([['unknown', 'owner'], ['unknown', 'owner']]);
    await e.show(id, 'Ц7');
    await expect(e.show(id, 'Ц4')).rejects.toThrow('уже нет');
    await expect(e.api.dispute(id, 'Ц4', 'no', 'x')).rejects.toThrow('измените их');
    seen.push(await e.copy(id));
    expect(seen.length).toBeGreaterThan(4);
    expect(seen.some((t) => t.includes(MARK) || t.includes('7431'))).toBe(false);
    // Для себя: о чужих людях не спрашивают вовсе, а прежний ответ и слово пользователя не пропадают.
    await e.api.dispute(id, 'Ц7', 'almost', 'Моё слово');
    await e.api.updateHero(id, { stage: 'me' });
    await e.api.saveUsage(id, { ...EMPTY_USAGE, weeks: 4, at: day });
    // Оценивали только то, чего на этой ступени нет, поэтому одной формы для уровня мало.
    const mine = await e.view(id);
    expect([mine.usage!.own, mine.answers['Ц5']!.verdict, mine.answers['Ц4'], mine.level.stats.use.level]).toEqual([true, 'yes', undefined, null]);
    await expect(e.api.assess(id, ['use'], BY, true)).rejects.toThrow('Выберите хотя бы одну');
    await e.api.updateHero(id, { stage: 'all' });
    await e.api.saveUsage(id, EMPTY_USAGE);
    const back = await e.view(id);
    expect([back.usage, back.answers['Ц5']]).toEqual([null, undefined]);
    expect(back.answers['Ц7']).toMatchObject({ verdict: 'almost', why: 'Моё слово', judge: { by: 'user' }, before: { verdict: 'no' } });
  });
  it('форма переживает перезапуск, а числа в ней стареют; испорченная не мешает герою открыться', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.saveUsage(id, { ...EMPTY_USAGE, active: 9, at: new Date().toLocaleDateString('sv-SE') });
    expect((await e.view(id)).answers['Ц4']!.verdict).toBe('yes');
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    const reopen = async (usage: unknown): Promise<HeroView> => {
      writeFileSync(file, JSON.stringify({ ...saved, usage }));
      const again = await engine(fake(yes), e.dir);
      await again.api.refreshHeroes();
      const h = await again.view(id);
      await again.close();
      return h;
    };
    // Похожее на ключ в источнике прячем один раз: при следующем обходе ответ тот же.
    const key: Hero = { ...structuredClone(saved), usage: { ...saved.usage!, from: `sk-ant-api03-${'a1B2c3D4'.repeat(6)}` } }; // leak-ok
    expect([recount(key), recount(key)]).toEqual([true, false]);
    expect(key.answers['Ц4']!.evidence[0]!.note).not.toContain('a1B2c3D4');
    expect((await reopen(saved.usage)).answers['Ц4']!.at).toBe(saved.answers['Ц4']!.at);
    expect((await reopen({ ...saved.usage!, at: '2020-01-01' })).answers['Ц4']!.verdict).toBe('unknown');
    const broken = await reopen({ active: 'много' });
    expect([broken.usage, broken.answers['Ц4']]).toEqual([null, undefined]);
  });
  it('чаты закрыли: прежнее «да» снимается сразу, без второго мнения', async () => {
    const claude = fake((id) => (id === 'Н10' ? { ...no(id), verdict: 'да' } : yes(id)));
    const e = await engine(claude);
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.updateHero(id, { chats: true });
    await e.api.assess(id, ['arm'], BY, true); await e.idle();
    expect((await e.view(id)).answers['Н10']!.verdict).toBe('yes');
    await e.api.updateHero(id, { chats: false });
    claude.asks.length = 0;
    await e.api.assess(id, ['arm'], BY, true); await e.idle();
    expect((await e.view(id)).answers['Н10']!.verdict).toBe('unknown');
    // Повторы по другим проверкам бывают, но о чатах второй раз не спрашивают.
    expect(claude.asks.filter((a) => a.ids.includes('Н10'))).toHaveLength(1);
  });
  it('ответ изменился, а файлы нет: решает второе мнение', async () => {
    const d = repo(APP);
    let round = 1;
    const f = fake((id, n) => {
      if (id === 'И2') return round === 1 ? yes(id) : n === 2 ? no(id) : yes(id);
      if (id === 'И3') return round === 1 ? yes(id) : no(id);
      return no(id);
    });
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    round = 2;
    commit(d, { 'README.md': 'x' });
    await e.api.assess(id, ['ui'], BY, true);
    const live = (await e.api.state()).jobs[0]!;
    await e.idle();
    // Второе мнение видно в ходе, но обращением к проекту не считается.
    expect(live.stats[0]!.steps).toBe(0);
    const h = await e.view(id);
    expect(h.answers['И2']).toMatchObject({ verdict: 'yes', second: expect.stringContaining('не подтвердило') as string });
    expect(h.answers['И3']).toMatchObject({ verdict: 'no', second: expect.stringContaining('подтвердило новый') as string });
    commit(d, { 'src/sum.ts': `${APP['src/sum.ts']}// правка\n` });
    const asked = f.asks.length;
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).answers['И2']!.second).toBeUndefined();
    expect(f.asks.slice(asked).filter((x) => x.ids.join() === 'И2')).toEqual([]);
  });
  it('прежний файл героя с неполным оспоренным ответом читается, новая оценка не падает', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.dispute(id, 'И8', 'yes', 'Есть');
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as { answers: Record<string, { before: Record<string, unknown> }> };
    h.answers['И8']!.before = { verdict: 'no', why: 'Нет', judge: { by: 'model', runner: 'claude', model: 'm', effort: 'high' }, at: '2026-12-01T00:00:00Z' };
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const again = await engine(fake(yes), e.dir);
    expect((await again.view(id)).answers['И8']!.before).toMatchObject({ id: 'И8', evidence: [] });
    await again.api.assess(id, ['ui'], BY, true);
    await again.idle();
    expect((await again.view(id)).left).toBeNull();
  });
  it('исключения из «почти» склеены без лишних точек, и в прежнем файле героя тоже', async () => {
    const almost = (id: string): Record<string, unknown> => ({ ...yes(id), verdict: 'почти', why: 'Почти всё', exceptions: ['Нет отмены.', 'Минимум 15.0.'] });
    const e = await engine(fake((id) => (id === 'И3' ? almost(id) : yes(id))));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    const good = 'Почти всё. Кроме: Нет отмены; Минимум 15.0.';
    expect((await e.view(id)).answers['И3']).toMatchObject({ verdict: 'almost', why: good });
    await e.close();
    const h = JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as { answers: Record<string, { why: string }> };
    h.answers['И3']!.why = 'Почти всё. Кроме: Нет отмены.; Минимум 15.0..';
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    expect((await (await engine(fake(yes), e.dir)).view(id)).answers['И3']!.why).toBe(good);
  });
  it('условия проверки сменились: ответ программы устарел, слово пользователя осталось', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть в меню');
    await e.close();
    const file = join(e.dir, 'heroes', `${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as { answers: Record<string, { checkVersion: number }> };
    for (const k of ['И8', 'И2']) h.answers[k]!.checkVersion = 0;
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const v = await (await engine(fake(no), e.dir)).view(id);
    expect(v.answers['И2']).toMatchObject({ verdict: 'unknown', judge: { by: 'program' } });
    expect(v.answers['И8']).toMatchObject({ verdict: 'yes', why: 'Отмена есть в меню', judge: { by: 'user' }, before: { verdict: 'unknown' } });
  });
  it('условия проверки о библиотеках сменились: пересчёт без исполнителя; слово пользователя, задание и выключенная сеть в силе', async () => {
    const d = repo({ ...APP, 'requirements.txt': 'flask\n' });
    const one = await engine(fake(no));
    const id = await one.api.addHero(draft(d));
    await one.close();
    const file = join(one.dir, `heroes/${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    const old = (k: string, verdict: 'yes' | 'no'): Hero['answers'][string] => ({ id: k, verdict, why: `Прежнее ${k}`, evidence: [], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: 1 });
    // Остальная безопасность отвечена: иначе у неё нет числа.
    const rest = kitOf('app').of('sec').filter((c) => c.id !== 'Б2').map((c) => c.id);
    const said = (k: string): Hero['answers'][string] => ({ ...old(k, 'no'), judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, checkVersion: KIT.get(k)!.version });
    h.answers = { ...Object.fromEntries(rest.map((k) => [k, said(k)])), Б2: old('Б2', 'yes'), Т4: { ...old('Т4', 'yes'), judge: { by: 'user' }, before: old('Т4', 'yes') } };
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const start = async (net: boolean, f: Fake): Promise<Engine> => {
      put(one.dir, { 'settings.json': JSON.stringify({ ...JSON.parse(readFileSync(join(one.dir, 'settings.json'), 'utf8')) as object, net, welcomed: true }) });
      const e = await createEngine({ dataDir: one.dir, programs, onState: () => undefined, runners: { claude: f }, github: noGithub });
      open.push(e);
      return e;
    };
    const seen = async (e: Engine): Promise<HeroView> => (await e.api.state()).heroes.find((x) => x.id === id)!;
    const quiet = await start(false, fake(no));
    await quiet.api.refreshHeroes();
    await new Promise((r) => setTimeout(r, 300));
    expect((await seen(quiet)).answers['Б2']!.why).toContain('нужна новая оценка');
    await quiet.close();
    const f = fake(no);
    const e = await start(true, f);
    await until(async () => (await seen(e)).answers['Б2']!.why.includes('requirements.txt'));
    const v = await seen(e);
    expect(v.answers['Б2']).toMatchObject({ verdict: 'unknown', gaps: ['requirements.txt: версии не закреплены: flask'], checkVersion: KIT.get('Б2')!.version });
    expect(v.answers['Т4']).toMatchObject({ verdict: 'yes', judge: { by: 'user' }, before: { verdict: 'no', why: expect.stringContaining('requirements.txt') as string } });
    expect(Object.keys(v.answers).sort()).toEqual([...rest, 'Б2', 'Т4'].sort());
    expect(v.changes).toMatchObject([{ stat: 'sec', from: 1, to: 0, note: 'Новые условия', items: [{ check: 'Б2', from: 'yes', to: 'unknown', cause: 'rules' }] }]);
    expect(f.asks).toEqual([]);
    await until(async () => readdirSync(join(one.dir, 'snapshots')).length === 0);
    expect(readdirSync(join(one.dir, 'snapshots'))).toEqual([]);
  });
  it('в «ИИ» добавились проверки: у продукта без модели на них отвечает программа, а нашлась модель — ждут оценки', async () => {
    const f = fake(no);
    const e = await engine(f);
    const dirs = [repo(APP), repo(APP)];
    const ids = [await e.api.addHero(draft(dirs[0]!)), await e.api.addHero(draft(dirs[1]!))];
    for (const id of ids) { await e.api.assess(id, ['ai'], BY, true); await e.idle(); }
    await e.close();
    const NEW = ['М11', 'М12', 'М13'];
    for (const id of ids) {
      const file = join(e.dir, `heroes/${id}.json`);
      const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
      h.answers = Object.fromEntries(Object.entries(h.answers).filter(([k]) => !NEW.includes(k)));
      put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    }
    commit(dirs[1]!, { 'src/ask.ts': "export const systemPrompt = 'x';\n" });
    put(e.dir, { 'settings.json': JSON.stringify({ ...JSON.parse(readFileSync(join(e.dir, 'settings.json'), 'utf8')) as object, net: false, welcomed: true }) });
    const again = await createEngine({ dataDir: e.dir, programs, onState: () => undefined, runners: { claude: f }, github: noGithub });
    open.push(again);
    const seen = async (id: string): Promise<HeroView> => (await again.api.state()).heroes.find((x) => x.id === id)!;
    await until(async () => (await seen(ids[0]!)).answers['М13'] !== undefined);
    const v = await seen(ids[0]!);
    expect(NEW.map((k) => [v.answers[k]!.verdict, v.answers[k]!.judge.by])).toEqual(NEW.map(() => ['na', 'program']));
    expect(v.level.stats.ai).toMatchObject({ na: true, thin: false });
    // Пересчёт прошёл обоих: у второго модель уже появилась.
    await until(async () => (await again.api.state()).waits.length === 0);
    expect(Object.keys((await seen(ids[1]!)).answers).filter((k) => NEW.includes(k))).toEqual([]);
    expect(f.asks).toEqual([]);
  });
  it('пересчёт без исполнителя ждёт конца оценки, а взятое задание не раздваивает', async () => {
    const d = repo({ ...APP, 'requirements.txt': 'flask\n' });
    const one = await engine(fake(no));
    const id = await one.api.addHero(draft(d));
    await one.close();
    const file = join(one.dir, `heroes/${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    h.answers['Б2'] = { id: 'Б2', verdict: 'no', why: 'Прежнее', evidence: [], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: KIT.get('Б2')!.version };
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const two = await engine(fake(no), one.dir);
    await two.show(id, 'Б2');
    await two.start(id);
    await two.close();
    const taken = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    taken.answers['Б2']!.checkVersion = 1;
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(taken), 'settings.json': JSON.stringify({ ...JSON.parse(readFileSync(join(one.dir, 'settings.json'), 'utf8')) as object, net: true, welcomed: true }) });
    let go = (): void => undefined;
    const wait = new Promise<void>((r) => { go = r; });
    const f = fake(no);
    const ask = f.ask.bind(f);
    f.ask = async (a) => { await wait; return ask(a); };
    const e = await createEngine({ dataDir: one.dir, programs, onState: () => undefined, runners: { claude: f }, github: noGithub });
    open.push(e);
    const seen = async (): Promise<HeroView> => (await e.api.state()).heroes.find((x) => x.id === id)!;
    await e.api.assess(id, ['ui'], BY, true);
    await e.api.refreshHeroes();
    await new Promise((r) => setTimeout(r, 300));
    expect((await seen()).answers['Б2']!.why).toContain('нужна новая оценка');
    go();
    await e.idle();
    await e.api.refreshHeroes();
    await until(async () => (await seen()).answers['Б2']!.why.includes('requirements.txt'));
    const v = await seen();
    expect(v.tasks.map((q) => q.plan.checks)).toEqual(taken.tasks.map((q) => q.plan.checks));
    expect(v.quests.filter((q) => q.checks.includes('Б2')).length).toBeLessThanOrEqual(1);
  });
  it('условия сменились, а сеть выключена: ключи и правила пересчитываются, сверка с интернетом ждёт', async () => {
    const one = await engine(fake(no));
    const id = await one.api.addHero(draft(repo(APP)));
    await one.close();
    const file = join(one.dir, `heroes/${id}.json`);
    const h = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    for (const k of ['Б1', 'Г1', 'Т1']) h.answers[k] = { id: k, verdict: 'no', why: 'Прежнее', evidence: [], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: 0 };
    put(one.dir, { [`heroes/${id}.json`]: JSON.stringify(h), 'settings.json': JSON.stringify({ ...JSON.parse(readFileSync(join(one.dir, 'settings.json'), 'utf8')) as object, net: false, welcomed: true }) });
    const e = await engine(fake(no), one.dir);
    await e.api.refreshHeroes();
    await until(async () => (await e.view(id)).answers['Г1']!.verdict === 'yes');
    const v = await e.view(id);
    expect([v.answers['Б1']!.verdict, v.answers['Т1']!.why]).toEqual(['yes', expect.stringContaining('нужна новая оценка') as string]);
  });
  it('у двух источников молчание расчёта об одном не теряется; удалённый герой не оставляет копий', async () => {
    const node = repo({ ...APP, 'package.json': '{"name":"x","devDependencies":{"electron":"^43.0.0"}}' });
    const py = repo({ 'requirements.txt': 'flask==1.0\n', 'app.py': 'print(1)\n' });
    const f = fake(no);
    const e = await engine(f);
    const id = await e.api.addHero(draft(node, { sources: [{ id: 'x', kind: 'folder', path: node, remote: null }, { id: 'y', kind: 'folder', path: py, remote: null }] }));
    await e.api.assess(id, ['stk'], BY, true);
    await e.idle();
    expect(f.asks.flatMap((x) => x.ids)).toContain('Т1');
    const copy = join(e.dir, 'repos', `${id}-${(await e.view(id)).sources[0]!.id}`);
    mkdirSync(copy, { recursive: true });
    await e.api.removeHero(id);
    expect(existsSync(copy)).toBe(false);
  });
  it('оспоренный ответ остаётся за пользователем и возвращается', async () => {
    const e = await engine(fake(no));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    await e.api.dispute(id, 'И8', 'yes', 'Отмена есть в меню');
    expect((await e.view(id)).level.wounds).not.toContain('И8');
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'yes', judge: { by: 'user' }, before: { verdict: 'no' } });
    await e.api.undispute(id, 'И8');
    expect((await e.view(id)).answers['И8']).toMatchObject({ verdict: 'no', judge: { by: 'model' } });
  });
});

describe('поиск исключений', () => {
  const run = async (e: Awaited<ReturnType<typeof engine>>, id: string): Promise<HeroView> => { await e.api.assess(id, ['ui'], BY, true); await e.idle(); return e.view(id); };
  it('«да» становится «нет», второе мнение его не возвращает; «нет» второй раз не спрашивают', async () => {
    let found = false;
    const f = fake((id) => (id === 'И3' ? no(id) : yes(id)), { hunt: (id) => (found && id === 'И8' ? flaw(id) : {}) });
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    const one = await run(e, id);
    expect(f.hunts.map((h) => h.ids)).toEqual([['И2', 'И7', 'И8', 'И11', 'И12', 'И13', 'И14']]);
    expect(f.hunts[0]!.a.prompt).toContain('Есть И8');
    expect(one.answers['И8']).toMatchObject({ verdict: 'yes', probe: { outcome: 'clean', was: 'yes', places: ['src/sum.ts: сложение'] } });
    expect(one.answers['И3']!.probe).toBeUndefined();
    // Расход первого вопроса и поиска сложен.
    expect(one.runs.at(-1)).toMatchObject({ input: 10 * (f.asks.length + 1) });
    found = true;
    commit(d, { 'README.md': 'x' });
    const asked = f.asks.length;
    const two = await run(e, id);
    expect(two.answers['И8']).toMatchObject({ verdict: 'no', probe: { outcome: 'found', was: 'yes' }, evidence: [{ file: 'src/sum.ts', line: 2, status: 'verified' }, {}] });
    expect(two.answers['И8']!.second).toBeUndefined();
    expect(two.level.wounds).toContain('И8');
    expect(f.asks.slice(asked).filter((x) => x.ids.join() === 'И8')).toEqual([]);
  });
  it('прежнее исключение само не проходит: снимает его названное исправление', async () => {
    let say: Record<string, unknown> = {};
    const f = fake(yes, { hunt: (id) => (id === 'И8' ? { ...clean(id), ...say } : {}) });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    say = flaw('И8');
    expect((await run(e, id)).answers['И8']!.verdict).toBe('no');
    say = {};
    const asked = f.hunts.length;
    const h = await run(e, id);
    expect(h.answers['И8']).toMatchObject({ verdict: 'no', probe: { outcome: 'found', flaws: [{ what: 'Не защищено И8' }] } });
    expect(f.hunts[asked]!.a.prompt).toContain('№1. Не защищено И8');
    // Первому запуску о прежней находке не говорят.
    expect(f.asks.at(-1)!.a.prompt).not.toContain('Не защищено');
    say = { fixed: [{ n: 1, file: 'src/sum.ts', line: 1, quote: 'export const sum' }] };
    // «Нет» сменилось на «да» без правки файлов: тут второе мнение нужно, и оно согласно.
    expect((await run(e, id)).answers['И8']).toMatchObject({ verdict: 'yes', probe: { outcome: 'clean' } });
  });
  it('находка помнится и после ответа «нет» без поиска, и когда к герою добавили источник', async () => {
    let round = 1;
    let at = 'src/sum.ts';
    const f = fake((id) => (round === 2 && id === 'И8' ? no(id) : { ...yes(id), evidence: [{ ...none, kind: 'quote', file: at, line: 1, quote: 'export const sum' }] }), { hunt: (id) => (round === 1 && id === 'И8' ? flaw(id) : {}) });
    const e = await engine(f);
    const d = repo(APP);
    const id = await e.api.addHero(draft(d));
    expect((await run(e, id)).answers['И8']!.verdict).toBe('no');
    round = 2;
    expect((await run(e, id)).answers['И8']).toMatchObject({ verdict: 'no', known: [{ what: 'Не защищено И8' }] });
    round = 3;
    at = `${basename(d)}/src/sum.ts`;
    await e.api.addSource(id, { id: 'y', kind: 'folder', path: repo({ 'b.ts': 'export const b = 1;\n' }), remote: null });
    const asked = f.hunts.length;
    const h = await run(e, id);
    expect(f.hunts[asked]!.a.prompt).toContain('№1. Не защищено И8');
    expect(h.answers['И8']).toMatchObject({ verdict: 'no', probe: { outcome: 'found', flaws: [{ file: at }] } });
  });
  it('повтор не стирает находку первого круга; задание не проваливается, если искать не вышло', async () => {
    let n = 0;
    let mode = 'первое';
    const f = fake(yes, { hunt: (id) => {
      if (id !== 'И8') return {};
      n += 1;
      if (mode === 'первое') return flaw(id, 'неопасно');
      if (mode === 'поздно') return { outcome: 'не успел' };
      return n % 2 ? flaw(id, 'опасно', 'const c = (a: number)') : { fixed: [{ n: 1, file: 'src/sum.ts', line: 1, quote: 'export const sum' }] };
    } });
    const d = repo(APP);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    expect((await run(e, id)).answers['И8']!.verdict).toBe('almost');
    commit(d, { 'src/sum.ts': 'export const sum = 1;\n// ---\nexport const quiet = 1;\nconst c = (a: number) => a * 2;\n' });
    mode = 'второе';
    n = 0;
    expect((await run(e, id)).answers['И8']).toMatchObject({ verdict: 'no', probe: { flaws: [{ quote: 'const c = (a: number)' }] } });
    expect(n).toBe(2);
    mode = 'поздно';
    await e.show(id, 'И8');
    await e.start(id);
    put(d, { 'src/extra.ts': 'export const undo = 1;\n' });
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect((await e.view(id)).quest!.state).not.toBe('failed');
    expect((await e.view(id)).quest!.state).not.toBe('done');
  });
  it('исполнитель держит разговор: исправляет в нём, принятое не меняется, нового вопроса нет', async () => {
    let note = '';
    let say: (run: string) => unknown = () => null;
    const f = fake(yes, {
      hunt: (id) => (id === 'И8' ? { ...flaw(id, 'неопасно'), outcome: 'не успел' } : id === 'И2' ? flaw(id, 'опасно', 'такой строки нет') : id === 'И7' ? flaw(id, 'неопасно') : {}),
      fix: (n, run) => { note = n; return say(run); },
    });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    // Второй ответ исправляет И2 и заодно пробует отменить принятое по И7 и И8.
    say = (run) => ({ run, checks: [flaw('И2'), clean('И7'), clean('И8')] });
    const h = await run(e, id);
    expect(f.hunts).toHaveLength(1);
    expect(note).toMatch(/- И2: Исключение не принято/);
    expect(note).not.toMatch(/- И[78]:/);
    expect(h.answers).toMatchObject({ И2: { verdict: 'no', probe: { outcome: 'found' } }, И7: { verdict: 'almost' }, И8: { verdict: 'almost' } });
    expect(h.runs.at(-1)!.kinds).toMatchObject({ hunt: { asks: 1, input: 10 }, fix: { asks: 1, input: 3, turns: 1 } });
    expect(h.runs.at(-1)!.kinds).not.toHaveProperty('hunt-retry');
    expect(Object.values(h.runs.at(-1)!.kinds!).reduce((n, k) => n + k.input, 0)).toBe(h.runs.at(-1)!.input);
  });
  it('исправить в разговоре не вышло: осторожный ответ остаётся, нового вопроса нет', async () => {
    for (const bad of ['чужой номер', 'не по форме', 'обрыв', 'молчит'] as const) {
      const f = fake(yes, {
        hunt: (id) => (id === 'И2' ? flaw(id, 'опасно', 'такой строки нет') : id === 'И8' ? flaw(id) : {}),
        fix: (_n, run) => {
          if (bad === 'обрыв') throw new RunnerError('failed', 'Обрыв связи');
          if (bad === 'не по форме') throw new RunnerError('format', 'Не по форме');
          return bad === 'молчит' ? { run, checks: [] } : { run: 'чужой', checks: [flaw('И2')] };
        },
      });
      const e = await engine(f);
      const h = await run(e, await e.api.addHero(draft(repo(APP))));
      expect(f.hunts, bad).toHaveLength(1);
      expect(h.left, bad).toBeNull();
      expect(h.answers, bad).toMatchObject({ И2: { verdict: 'yes', probe: { outcome: 'skipped' } }, И8: { verdict: 'no', probe: { outcome: 'found' } } });
    }
  });
  it('чужой номер в первом ответе исправляют в том же разговоре', async () => {
    let note = '';
    const f = fake(yes, { fix: (n, run) => { note = n; return { run, checks: [clean('И2'), clean('И7'), flaw('И8')] }; } });
    const ask = f.ask.bind(f);
    f.ask = (a) => ask({ ...a, ...(a.review ? { review: (v) => a.review!({ ...(v as object), run: 'чужой' }) } : {}) });
    const e = await engine(f);
    const h = await run(e, await e.api.addHero(draft(repo(APP))));
    expect(f.hunts).toHaveLength(1);
    expect(note).toContain('чужой номер');
    // Ничего не засчитано — и сказано об этом, иначе модель не повторит найденное.
    expect(note).toContain('ничего не засчитано');
    expect(note).not.toContain('засчитаны');
    expect(h.answers).toMatchObject({ И2: { probe: { outcome: 'clean' } }, И8: { verdict: 'no' } });
  });
  it('настоящий исполнитель по API: поиск исправлен в том же разговоре, файл читали один раз', async () => {
    const s = await fakeApi((_n, x) => {
      const prompt = String(x.body!.messages[1]!.content);
      const [run, ids] = [/Номер оценки: (\w+)/.exec(prompt)![1]!, [...prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!)];
      const sent = (v: object) => ({ calls: [{ name: 'answer', args: { run, ...(inWords(v) as object) } }] });
      if (prompt.includes('Перепроверь каждую находку')) return sent({ findings: [still(1)] });
      if (!prompt.includes('Попробуй опровергнуть')) return sent({ summary: 'Коротко', unreleased: null, answers: ids.map((id) => (id === 'И8' ? yes(id) : no(id))) });
      const said = String(x.body!.messages.at(-1)!.content);
      if (results(x).length === 0) return { calls: [{ name: 'read_file', args: { path: 'src/sum.ts', why: 'смотрю' } }] };
      return sent({ checks: [flaw('И8', 'опасно', said.includes('- И8: Исключение не принято') ? 'export const quiet' : 'такой строки нет')] });
    });
    try {
      const e = await engine({ ...createApi({ id: 'api-test1', name: 'Сервис', url: s.url, model: 'fake', needsKey: false, key: async () => null }), id: 'claude' });
      const h = await run(e, await e.api.addHero(draft(repo(APP))));
      expect(h.answers['И8']).toMatchObject({ verdict: 'no', probe: { outcome: 'found', was: 'yes' } });
      expect(h.runs.at(-1)!.kinds).toMatchObject({ hunt: { asks: 1, turns: 2 }, fix: { asks: 1, turns: 1 } });
      // Вопрос, поиск и перепроверка опасного: три разговора, поиск в своём и исправлен.
      expect(s.chats().filter((x) => x.body!.messages.length === 2)).toHaveLength(3);
      expect(h.answers['И8']!.probe!.flaws).toMatchObject([{ harm: true, recheck: { harm: true } }]);
    } finally { await s.close(); }
  });
  it('в задании: исправленный поиск засчитан, сбой и негодный ответ прерывают проверку', async () => { for (const how of ['обрыв', 'не по форме', 'досмотрел'] as const) {
    let fixed = false;
    let note = '';
    const f = fake((id) => (fixed ? yes(id) : no(id)), { hunt: () => ({ outcome: 'не успел', places: [] }), fix: (n, run) => {
      note = n;
      if (how === 'обрыв') throw new RunnerError('failed', 'Обрыв связи');
      if (how === 'не по форме') throw new RunnerError('format', 'Не по форме');
      return { run, checks: [clean('И8')] };
    } });
    const d = repo(APP);
    const e = await engine(f);
    const id = await e.api.addHero(draft(d));
    await run(e, id);
    await e.show(id, 'И8');
    await e.start(id);
    put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 1;\n` });
    fixed = true;
    await e.api.refreshHeroes();
    await e.check(id, (await e.view(id)).works[0]!.path, null, false);
    await e.idle();
    expect(f.hunts, how).toHaveLength(1);
    expect(note).toContain('только если досмотрел');
    const h = await e.view(id);
    expect(h.answers['И8']!.verdict, how).toBe(how === 'досмотрел' ? 'yes' : 'no');
    expect(h.quest!.state === 'done', how).toBe(how === 'досмотрел');
  } });
  it('в замечании названо каждое непринятое исключение', async () => {
    let note = '';
    const two = (id: string) => ({ ...flaw(id), flaws: [...flaw(id, 'опасно', 'такой строки нет').flaws as object[], ...flaw(id, 'неопасно', 'и такой нет').flaws as object[]] });
    const f = fake(yes, { hunt: (id) => (id === 'И8' ? two(id) : {}), fix: (n, run) => { note = n; return { run, checks: [] }; } });
    const e = await engine(f);
    const h = await run(e, await e.api.addHero(draft(repo(APP))));
    expect(note).toMatch(/- И8: Исключения не приняты: 1-е — .+; 2-е — /);
    // На экран номера из ответа модели не попадают.
    expect(h.answers['И8']!.probe!.note).not.toMatch(/\d-е/);
  });
  it('в замечании названы все прежние исключения, о которых промолчали', async () => {
    let round = 1;
    let note = '';
    const f = fake(yes, {
      hunt: (id) => (round === 1 && id === 'И8' ? { ...flaw(id), flaws: [...flaw(id).flaws as object[], ...flaw(id, 'опасно', 'export const sum').flaws as object[]].map((x, i) => (i ? { ...x, line: 1 } : x)) } : {}),
      fix: (n, run) => { note = n; return { run, checks: [] }; },
    });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    await run(e, id);
    round = 2;
    expect((await run(e, id)).answers['И8']!.verdict).toBe('no');
    expect(note).toContain('№1, №2');
  });
  it('сбой поиска ответ не портит; остановка прерывает оценку', async () => {
    const f = fake(yes, { failHunt: () => { throw new RunnerError('failed', 'Обрыв связи.'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP)));
    const h = await run(e, id);
    expect(h.left).toBeNull();
    expect(h.answers['И8']).toMatchObject({ verdict: 'yes', probe: { outcome: 'skipped', note: 'Обрыв связи' } });
    expect(f.hunts).toHaveLength(1);
    let stop: (() => void) | null = null;
    const g2 = fake(yes, { failHunt: () => { stop!(); throw new RunnerError('stopped', 'Остановлено'); } });
    const e2 = await engine(g2);
    const id2 = await e2.api.addHero(draft(repo(APP)));
    await e2.api.assess(id2, ['ui'], BY, true);
    const job = (await e2.api.state()).jobs[0]!.id;
    stop = () => void e2.api.stop(job);
    await e2.idle();
    expect(await e2.view(id2)).toMatchObject({ left: { why: 'Вы остановили оценку', stats: ['ui'] }, answers: {} });
  });
  it('в задании без поиска не засчитываем: сбой и «не успел» прерывают проверку', async () => {
    for (const bad of ['сбой', 'не успел']) {
      let fixed = false;
      const f = fake((id) => (fixed ? yes(id) : no(id)), { hunt: () => (bad === 'не успел' ? { outcome: bad } : {}), failHunt: () => { if (bad === 'сбой') throw new RunnerError('failed', 'Обрыв связи'); } });
      const d = repo(APP);
      const e = await engine(f);
      const id = await e.api.addHero(draft(d));
      await run(e, id);
      await e.show(id, 'И8');
      await e.start(id);
      put(d, { 'src/sum.ts': `${APP['src/sum.ts']}export const undo = 1;\n` });
      fixed = true;
      await e.api.refreshHeroes();
      await e.check(id, (await e.view(id)).works[0]!.path, null, false);
      await e.idle();
      const h = await e.view(id);
      expect(h.answers['И8']!.verdict, bad).toBe('no');
      expect(h.quest!.state, bad).not.toBe('done');
    }
  });
  it('секрет из слов модели в данные не попадает', async () => {
    const key = `AKIA${'ABCDEFGHIJKLMNOP'}`;
    const f = fake((id) => (id === 'И3' ? { ...no(id), evidence: [{ ...none, kind: 'searched', where: [`src ${key}`] }] } : yes(id)), {
      hunt: (id) => (id === 'И2' ? { places: [{ file: 'src/sum.ts', what: `ключ ${key}` }] } : id === 'И8' ? { ...flaw(id), flaws: [{ what: `Ключ ${key}`, harm: 'опасно', file: 'src/key.ts', line: 1, quote: `key = '${key}'` }] } : {}),
    });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo({ ...APP, 'src/key.ts': `export const key = '${key}';\n` })));
    const h = await run(e, id);
    expect(h.answers['И8']!.verdict).toBe('no');
    expect(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')).not.toContain(key);
    // Строка с пометкой на месте секрета узнаётся: исключение не пропало само.
    const again = await run(e, id);
    expect(again.answers['И8']!.verdict).toBe('no');
  });
});
