import { HERO_TYPES } from '../src/core/types.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { meter } from '../src/app/assess.ts';
import { gated, partsOf } from '../src/app/parts.ts';
import { kitOf } from '../src/core/checks.ts';
import { NO_USAGE, RunnerError, type Ask, type Runner } from '../src/runners/types.ts';
import { APP, BY, closeAll, draft, engine, fake, flaw, no, yes, type Fake } from './appWorld.ts';
import { repo } from './helpers.ts';

afterEach(closeAll);
const arm = kitOf('app').of('arm').filter((k) => k.by !== 'program' && k.by !== 'trial');
const wide = (f: Fake): Fake => ({ ...f, atOnce: 16 });
const study = async (f: Fake) => {
  const e = await engine(f);
  const id = await e.api.addHero(draft(repo(APP)));
  await e.api.assess(id, ['arm'], BY, true);
  await e.idle();
  return e.view(id);
};

describe('деление характеристики на разговоры', () => {
  it('длинная делится поровну и по порядку, короткая остаётся целой', () => {
    const parts = partsOf(arm);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flat()).toEqual(arm);
    const heft = parts.map((p) => p.reduce((n, k) => n + (k.hunt ? 2 : 1), 0));
    expect(Math.max(...heft) - Math.min(...heft)).toBeLessThanOrEqual(2);
    for (const type of HERO_TYPES) for (const stat of kitOf(type).assessed) {
      const all = kitOf(type).of(stat);
      const got = partsOf(all);
      expect(got.flat(), `${type} ${stat}`).toEqual(all);
      expect(got.every((p) => p.length > 0)).toBe(true);
      // Части разошлись бы в том, выходила ли версия.
      if (stat === 'rel') expect(partsOf(all.filter((k) => k.by !== 'program' && k.by !== 'trial'))).toHaveLength(1);
    }
    expect(partsOf(arm.slice(0, 1))).toEqual([arm.slice(0, 1)]);
    expect(partsOf([])).toEqual([]);
  });
  it('частями спрашивает только тот, кто держит много разговоров; ответы те же', async () => {
    const [one, many] = [fake(yes), fake(yes)];
    const a = await study(one);
    const b = await study(wide(many));
    expect(new Set(one.asks.map((x) => x.ids.join())).size).toBeLessThan(new Set(many.asks.map((x) => x.ids.join())).size);
    const said = (v: typeof a) => Object.values(v.answers).map((x) => [x.id, x.verdict]).sort();
    expect(said(b)).toEqual(said(a));
    expect(b.left).toBeNull();
    // Каждую проверку спросили в одной части.
    const first = many.asks.filter((x) => !x.a.prompt.includes('Это повтор')).flatMap((x) => x.ids);
    expect(new Set(first).size).toBe(first.length);
  });
  it('исключения ищет один разговор на всю характеристику, когда ответили все части', async () => {
    const f = wide(fake(yes));
    await study(f);
    const parts = f.asks.filter((x) => x.a.kind === 'answer');
    expect(parts.length).toBeGreaterThan(1);
    expect(f.hunts).toHaveLength(1);
    // В нём проверки из разных частей.
    expect(parts.filter((p) => p.ids.some((id) => f.hunts[0]!.ids.includes(id))).length).toBeGreaterThan(1);
  });
  it('не вышла одна часть — остальные остановлены, причина названа настоящая; лимит не повторяем', async () => {
    for (const [kind, tries] of [['failed', 2], ['limit', 1]] as const) {
      const f = wide(fake(yes));
      const stopped: boolean[] = [];
      let tried = 0;
      f.ask = async (a: Ask) => {
        if (a.prompt.includes(`### ${arm.at(-1)!.id}. `)) { tried += 1; throw new RunnerError(kind, 'Не вышло'); }
        await new Promise<void>((r) => { a.signal!.addEventListener('abort', () => { r(); }); setTimeout(r, 3_000); });
        stopped.push(a.signal!.aborted);
        throw new RunnerError('stopped', 'Остановлено');
      };
      const v = await study(f);
      expect(tried, kind).toBe(tries);
      expect(stopped.length).toBeGreaterThan(0);
      expect(stopped.every(Boolean)).toBe(true);
      expect(v.left).toMatchObject({ stats: ['arm'], why: 'Не вышло' });
    }
  });
  it('разовый сбой части соседних не губит', async () => {
    const f = wide(fake(yes));
    const ask = f.ask.bind(f);
    let failed = false;
    f.ask = async (a: Ask) => { if (!failed && a.prompt.includes(`### ${arm.at(-1)!.id}. `)) { failed = true; throw new RunnerError('failed', 'Обрыв связи'); } return ask(a); };
    const v = await study(f);
    expect(failed).toBe(true);
    expect(v.left).toBeNull();
    expect(arm.every((k) => v.answers[k.id])).toBe(true);
  });
  it('фраза о характеристике — от худшей части, по ответам до поиска исключений', async () => {
    const last = arm.at(-1)!.id;
    const said = async (say: typeof no, hunt?: typeof no): Promise<string | undefined> => {
      const f = wide(fake((id) => (id === last ? say(id) : yes(id)), hunt ? { hunt } : {}));
      const ask = f.ask.bind(f);
      f.ask = async (a: Ask) => { const r = await ask(a); return a.kind === 'answer' ? { ...r, json: { ...(r.json as object), summary: a.prompt.includes(`### ${last}. `) ? 'Тут плохо' : 'Тут хорошо' } } : r; };
      return (await study(f)).summaries.arm;
    };
    expect(await said(no)).toBe('Тут плохо');
    // Поиск понизил ответы первой части, но её фраза писалась, когда всё было хорошо.
    expect(await said(no, (id) => (id === last ? {} : flaw(id)))).toBe('Тут плохо');
    expect(await said((id) => ({ ...no(id), verdict: 'неизвестно' }))).toBe('Тут плохо');
  });
});

describe('очередь разговоров', () => {
  it('сразу не больше ширины; после остановки ждущие не начинаются', async () => {
    let now = 0;
    let most = 0;
    let began = 0;
    const slow = { ask: async (a: Ask) => { began += 1; now += 1; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 20)); now -= 1; if (a.model === 'плохая') throw new RunnerError('failed', 'сбой'); return { json: 1 }; } } as unknown as Runner;
    const g = gated(slow, 2);
    const stop = new AbortController();
    const ask = (model = '') => g.ask({ model, signal: stop.signal } as Ask);
    const got = await Promise.allSettled([ask(), ask('плохая'), ask(), ask(), ask('плохая')]);
    expect(got.map((x) => x.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'rejected']);
    expect([most, began]).toEqual([2, 5]);
    const rest = Promise.allSettled([ask(), ask(), ask(), ask()]);
    stop.abort();
    expect((await rest).map((x) => (x.status === 'rejected' ? (x.reason as RunnerError).kind : 'ok'))).toEqual(['ok', 'ok', 'stopped', 'stopped']);
    expect(began).toBe(7);
  });
  it('расход помнит самый долгий разговор каждого вида', async () => {
    const spent = meter();
    const times = [5, 9, 3, 7];
    const r = spent.of({ ask: async () => ({ json: 1, model: '', usage: { ...NO_USAGE, input: 1 }, ms: times.shift()! }) } as unknown as Runner);
    for (const kind of ['answer', 'answer', 'answer', 'hunt'] as const) await r.ask({ kind } as Ask);
    expect(spent.kinds().kinds).toMatchObject({ answer: { ms: 17, longest: 9 }, hunt: { ms: 7, longest: 7 } });
  });
});
