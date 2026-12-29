import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { socketPath } from '../src/app/agents.ts';
import { apply, TRIFLES } from '../src/app/apply.ts';
import type { Hero, Quest } from '../src/contract/state.ts';
import type { Objection } from '../src/core/accepted.ts';
import { NOTES } from '../src/core/cause.ts';
import { kitFor, kitOf } from '../src/core/checks.ts';
import { quests, questText } from '../src/core/quest.ts';
import { graded, isMinor } from '../src/core/rank.ts';
import { ship } from '../src/core/ship.ts';
import type { Answer, Answers, Cost, Flaw, Verdict, Way } from '../src/core/types.ts';
import { BY, closeAll, engine, fake, yes } from './appWorld.ts';
import { put, repo, tmp } from './helpers.ts';
import { dropUsers, socketUser } from './socketUser.ts';

afterEach(async () => { dropUsers(); await closeAll(); });
const KIT = kitOf('app');
const AT = '2026-12-20T10:00:00.000Z';
const STORY = 'Закрыл окно во время записи и потерял её';
const at = (line: number, way: Way, cost: Cost, more: Partial<Flaw> = {}): Flaw => graded({ what: `Место ${line}`, harm: false, file: 'src/a.ts', line, quote: `row${line}();`, grade: { way, cost, story: STORY, v: 1 }, near: { rows: [`row${line}();`], up: `up${line}`, down: `down${line}` }, ...more });
const [critical, important, minor] = [(n: number) => at(n, 'work', 'loss'), (n: number) => at(n, 'fault', 'trouble'), (n: number) => at(n, 'rare', 'trouble')];
const said = (id: string, verdict: Verdict, flaws: Flaw[] = [], more: Partial<Answer> = {}): Answers => {
  const small = flaws.filter(isMinor);
  return { [id]: { id, verdict, why: `Причина ${id}`, evidence: [{ kind: 'quote', file: 'src/a.ts', quote: 'x', status: 'verified' }], judge: { by: 'model', runner: 'claude', model: 'opus', effort: 'high' }, at: AT, checkVersion: KIT.get(id)!.version, ...(flaws.length ? { probe: { outcome: 'found', was: 'yes', places: [], flaws: flaws.filter((f) => !isMinor(f)), ...(small.length ? { minor: small } : {}) } } : {}), ...more } };
};
const all = (verdict: Verdict = 'yes'): Answers => Object.assign({}, ...KIT.checks.map((c) => said(c.id, verdict))) as Answers;
const quest = (id: string, state: Quest['state'], places: Flaw[]): Quest => ({ id: `q-${id}`, plan: { key: id, checks: [id], title: 'Исправить', why: '', wound: false, gains: [] }, text: 'Текст', state, openedAt: AT, base: {}, places: { [id]: places } });
const hero = (more: Partial<Hero>): Hero => ({ version: 1, id: 'hero-one', name: 'one', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [], createdAt: AT, assessedAt: AT, answers: {}, readers: ['claude'], runs: [{ id: 'r', reason: 'assess', at: AT, ms: 1, by: BY, stats: ['arm'], input: 0, output: 0, usd: null }], tasks: [], changes: [], path: [], scenes: [], trials: [], usage: null, unreleased: false, ...more }) as unknown as Hero;

/** Необязательные проверки веса 1 и 3, где бывают места. */
const by = (w: number) => KIT.checks.find((c) => c.hunt && !c.wound && c.weight === w && c.by === 'model' && !c.release)!.id;
const [LIGHT, HEAVY] = [by(1), by(3)];

describe('порядок заданий', () => {
  it('критичная находка веса 1 выше важной веса 3, а та выше проверки без мест', () => {
    const none = KIT.checks.find((c) => c.weight === 3 && !c.wound && c.by === 'model' && c.id !== HEAVY)!.id;
    const list = quests(KIT, { ...said(none, 'no'), ...said(HEAVY, 'almost', [important(1)]), ...said(LIGHT, 'no', [critical(2)]) });
    expect(list.map((q) => [q.key, q.shelf, q.story])).toEqual([[LIGHT, 'critical', STORY], [HEAVY, 'important', STORY], [none, 'rest', undefined]]);
  });
  it('ранение без названных мест — критично; обязательное внутри раздела первым', () => {
    const list = quests(KIT, { ...said(HEAVY, 'almost', [important(1)]), ...said('И8', 'almost', [important(1)]), ...said('Н12', 'no') });
    expect(list.map((q) => [q.key, q.shelf, q.wound])).toEqual([['Н12', 'critical', true], ['И8', 'important', false], [HEAVY, 'important', false]]);
  });
  it('в тексте задания важность и сценарий есть, а мелочи нет', () => {
    const a = said('И8', 'no', [critical(1), important(2), minor(3)]);
    const t = questText(KIT, 'Демо', quests(KIT, a)[0]!, a);
    expect(t).toContain(`> 1. Критично, не перепроверено: Место 1. ${STORY} — src/a.ts:1`);
    expect(t).toContain(`> 2. Важно: Место 2. ${STORY} — src/a.ts:2`);
    expect(t).not.toContain('Место 3');
  });
});

describe('взятое задание, где остались одни мелочи', () => {
  it('закрывается само, без «засчитано вами», и в прогресс не входит', () => {
    const h = hero({ answers: { ...all(), ...said('И8', 'no', [critical(1), important(2)]) }, tasks: [quest('И8', 'sent', [critical(1), important(2)])] });
    apply(h, Object.values(said('И8', 'yes', [minor(1), minor(2)])), { note: NOTES.assess, title: '', scene: false });
    expect(h.tasks[0]).toMatchObject({ state: 'done', reason: TRIFLES });
    expect(h.tasks[0]).not.toHaveProperty('byUser');
    expect(h.changes.at(-1)!.items).toMatchObject([{ check: 'И8', cause: 'rank' }]);
    expect(h.path.at(-1)!.items.some((x) => x.own)).toBe(false);
  });
  it('место исправили или осталось важное — сдают как обычно', () => {
    for (const next of [said('И8', 'yes', [minor(9)]), said('И8', 'almost', [important(1), minor(2)])]) {
      const h = hero({ answers: { ...all(), ...said('И8', 'no', [critical(1), important(2)]) }, tasks: [quest('И8', 'sent', [critical(1), important(2)])] });
      apply(h, Object.values(next), { note: NOTES.assess, title: '', scene: false });
      expect(h.tasks[0]!.state).toBe('sent');
    }
  });
});

describe('пора выпускать', () => {
  const now = (more: Partial<Hero>) => { const h = hero({ answers: all(), ...more }); const s = ship(kitFor(h), h); return s && [s.say, ...('spots' in s ? s.spots.map((x) => `${x.check.id}:${x.flaw?.line ?? '?'}`) : (s.say === 'ask' ? s.checks : s.polish).map((c) => c.id))]; };
  const sure = (line: number): Flaw => ({ ...critical(line), recheck: { harm: true, why: 'Копии нет' } });
  it('важное, мелочи и взятые задания не мешают; обязательные без критичного — «можно улучшить»', () => {
    expect(now({})).toEqual(['ship']);
    expect(now({ answers: { ...all(), ...said(HEAVY, 'yes', [minor(1)]), ...said(LIGHT, 'almost', [important(1)]) }, tasks: [quest(HEAVY, 'sent', [])] })).toEqual(['ship']);
    expect(now({ answers: { ...all(), ...said('Н12', 'almost'), ...said('И8', 'no', [1, 2, 3, 4].map(important)) } })).toEqual(['ship', 'И8', 'Н12']);
  });
  it('подтверждённое критичное и ранение без мест — исправить', () => {
    expect(now({ answers: { ...all(), ...said(LIGHT, 'no', [sure(1), critical(2)]), ...said('И8', 'no') } })).toEqual(['fix', 'И8:?', `${LIGHT}:1`]);
  });
  it('критичное без перепроверки и ранение без важности — сначала спросить', () => {
    expect(now({ answers: { ...all(), ...said(LIGHT, 'no', [critical(2)]) } })).toEqual(['recheck', `${LIGHT}:2`]);
    const { grade: _, ...blank } = important(3);
    expect(now({ answers: { ...all(), ...said('И8', 'no', [blank]) } })).toEqual(['recheck', 'И8:3']);
    expect(now({ answers: { ...all(), ...said(LIGHT, 'almost', [blank]) } })).toEqual(['ship']);
  });
  it('обязательная без ответа — называем её; неизученный герой — совета нет', () => {
    expect(now({ answers: { ...all(), ...said('И8', 'unknown') } })).toEqual(['ask', 'И8']);
    expect(now({ answers: {} })).toBeNull();
  });
  it('критичное помним под прямым «нет», принятое человеком не мешает', () => {
    const under = (f: Flaw): Partial<Hero> => ({ answers: { ...all(), ...said(LIGHT, 'no', [], { known: [f] }) } });
    expect(now(under(critical(1)))).toEqual(['recheck', `${LIGHT}:1`]);
    expect([now(under(minor(1))), now(under({ ...critical(1), agreed: true }))]).toEqual([['ship'], ['ship']]);
  });
  it('возражение на критичную находку убирает задание, но выпуск она держит', () => {
    const f = sure(1);
    const objections: Objection[] = [{ check: 'И8', version: KIT.get('И8')!.version, flaw: f, kind: 'checked', why: 'Проверит человек', at: AT, agent: 'codex' }];
    expect(now({ answers: { ...all(), ...said('И8', 'no', [f]) }, objections })).toEqual(['fix', 'И8:1']);
  });
});

describe('что видит агент', () => {
  async function world(answers: Answers, more: Partial<Hero> = {}) {
    const [dir, d] = [tmp(), repo({ 'src/a.ts': 'row1();\n' })];
    put(dir, { 'heroes/hero-one.json': JSON.stringify(hero({ answers, sources: [{ id: 'src-one', kind: 'folder', path: d, remote: null }], ...more })), 'settings.json': JSON.stringify({ version: 1, welcomed: true, agents: true, agentsSubmit: true }) });
    await engine(fake(yes), dir);
    return { u: await socketUser(socketPath(dir), d), disk: () => JSON.parse(readFileSync(join(dir, 'heroes/hero-one.json'), 'utf8')) as Hero };
  }
  it('важность в списке и в задании; мелочь не показана, возражать на неё нечего', async () => {
    const { u } = await world({ ...said('И8', 'no', [critical(1), minor(3)]), ...said(HEAVY, 'almost', [important(2)]) });
    const list = (await u.tool('list_tasks')).text;
    expect(list).toMatch(/1\. [^\n]+Ключ: И8\. Критично\. Ранение\n> Критично, не перепроверено: Место 1\. Закрыл/);
    expect(list).toMatch(new RegExp(`2\\. [^\\n]+Ключ: ${HEAVY}\\. Важно\\n> Важно: Место 2`));
    expect(list).not.toMatch(/Место 3|выпускать/);
    const task = (await u.tool('get_task', { task: 'И8' })).text;
    expect(task).toContain('> 1. Критично, не перепроверено: Место 1');
    expect(task).not.toContain('Место 3');
    const { keyOf } = await import('../src/app/accept.ts');
    const r = await u.tool('dispute_finding', { finding: keyOf('И8', minor(3), []), kind: 'так задумано', why: 'Не нужно' });
    expect([r.bad, r.text]).toEqual([true, expect.stringContaining('Это мелочь: исправлять её не нужно') as string]);
  });
  it('сначала отобранное, потом остальное критичное, а попутное помечено: ключи прежние, взять его можно', async () => {
    const heavy: Flaw = { ...critical(4), recheck: { harm: true, why: 'Копии нет' } };
    const answers = { ...all(), ...said('И8', 'no', [heavy]), ...said(HEAVY, 'almost', [important(2), important(9)]), ...said(LIGHT, 'almost', [important(6)]) };
    const { u, disk } = await world(answers, { focus: { at: AT, of: 4, picks: [{ check: HEAVY, flaw: important(2) }] } });
    const list = (await u.tool('list_tasks')).text;
    expect([...list.matchAll(/Ключ: (\S+?)\..*$/gm)].map((m) => [m[1], m[0].includes('. Попутно')])).toEqual([[HEAVY, false], ['И8', false], [LIGHT, true]]);
    expect(list).toContain('беритесь за них, только если человек попросил');
    // В задании только отобранное место, о другом сказано числом.
    const task = (await u.tool('get_task', { task: HEAVY })).text;
    expect([task.includes('Место 2'), task.includes('Место 9'), task.includes('Других мест у этой проверки: 1')]).toEqual([true, false, true]);
    await u.tool('take_task', { task: LIGHT });
    expect(disk().tasks.map((q) => q.plan.key)).toEqual([LIGHT]);
  });
  it('ключ в отобранном месте вычищен, и место из-за этого не теряется', async () => {
    const key = ['sk', 'ant', 'api03', 'Zx9'.repeat(12)].join('-');
    const f = { ...important(2), what: `Ключ ${key} виден всем`, quote: `const k = '${key}';` };
    const { u } = await world({ ...all(), ...said(HEAVY, 'almost', [f, important(9)]) }, { focus: { at: AT, of: 2, picks: [{ check: HEAVY, flaw: f }] } });
    const all2 = [(await u.tool('list_tasks')).text, (await u.tool('get_task', { task: HEAVY })).text];
    expect(all2.join()).not.toContain(key);
    expect(all2[0]).toMatch(new RegExp(`1\\. [^\\n]+Ключ: ${HEAVY}\\. Важно\\n`));
    expect(all2[1]).not.toContain('Место 9');
  });
  it('всё отобранное исправлено — срочного нет, и за попутным не зовём', async () => {
    const { u } = await world({ ...all(), ...said(HEAVY, 'almost', [important(9)]) }, { focus: { at: AT, of: 2, picks: [{ check: HEAVY, flaw: important(2) }] }, tasks: [{ ...quest(HEAVY, 'done', [important(2)]), others: 1 }] });
    expect((await u.tool('list_tasks')).text).toContain('срочных заданий нет');
    const done = (await u.tool('get_task', { task: `q-${HEAVY}` })).text;
    expect(done).toContain('Работа принята');
    expect(done).not.toContain('Это отдельное задание');
  });
  it('такая же строка есть среди мелочей: на критичную возразить можно, и мелочью её не называем', async () => {
    const twin = { file: 'src/a.ts', quote: 'catch {}' };
    const { u } = await world(said('И8', 'no', [{ ...critical(1), ...twin }, { ...minor(3), ...twin }]));
    const { keyOf } = await import('../src/app/accept.ts');
    const r = await u.tool('dispute_finding', { finding: keyOf('И8', { ...critical(1), ...twin }, []), kind: 'так задумано', why: 'Не нужно' });
    expect([r.bad, r.text]).not.toEqual([true, expect.stringContaining('Это мелочь') as string]);
    expect(r.bad, r.text).toBe(false);
  });
  it('править нечего — совет выпускать; обязательная без ответа — названа, а о форме владельца ни слова', async () => {
    const own = KIT.checks.filter((c) => c.by === 'owner');
    const done = await world({ ...all(), ...Object.assign({}, ...own.map((c) => said(c.id, 'unknown', [], { judge: { by: 'owner' } }))) as Answers });
    expect((await done.u.tool('list_tasks')).text).toContain('Критичного не осталось, можно выпускать');
    const ask = await world({ ...all(), ...said('И8', 'unknown') });
    const text = (await ask.u.tool('list_tasks')).text;
    expect(text).toContain('выпускать рано: обязательные проверки без ответа — И8 «');
    expect(text).not.toContain('Дальше выгоднее');
  });
});
