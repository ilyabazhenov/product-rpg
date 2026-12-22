import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Draft, Effort, Hero, HeroView, StatProgress } from '../src/contract/state.ts';
import { createEngine, type Engine } from '../src/app/engine.ts';
import { kitFor, kitOf } from '../src/core/checks.ts';
import { unasked } from '../src/core/levels.ts';
import { HERO_TYPES } from '../src/core/types.ts';
import { apply, trackRules } from '../src/app/apply.ts';
import { setUsage } from '../src/app/usage.ts';
import { OUTDATED } from '../src/core/change.ts';
import { lastJudge } from '../src/app/tasks.ts';
import { recount, retype } from '../src/app/usage.ts';
import { EMPTY_USAGE, type Usage } from '../src/core/usage.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { RunnerError, type Ask, type Reply, type Runner } from '../src/runners/types.ts';
import { GithubError, type Github } from '../src/sources/github.ts';
import { commit, g, pptx, put, repo, tmp } from './helpers.ts';
import { quests, type Quests } from './quests.ts';

const KIT = kitOf('app');

const programs = createPrograms();
const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
const APP = {
  'package.json': '{"type":"module","name":"demo","productName":"Демо","dependencies":{},"scripts":{"test":"vitest run"}}',
  '.gitignore': 'node_modules\n.env\n', 'CLAUDE.md': '# Правила\n\nЗапуск тестов: `npm test`.\n',
  'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const quiet = (a: number): number => a * 2;\n',
  'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { quiet, sum } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\nit('молчит', () => { quiet(1); });\n",
};

type Asked = { ids: string[]; a: Ask }[];
/** `hunts` — вопросы «попробуй опровергнуть», отдельно от обычных. */
interface Fake extends Runner { asks: Asked; hunts: Asked }
type Say = (id: string, n: number) => Record<string, unknown>;
const none = { file: null, line: null, quote: null, commit: null, command: null, output: null, date: null, url: null, where: null };
const yes = (id: string): Record<string, unknown> => ({ id, verdict: 'да', why: `Есть ${id}`, exceptions: [], evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum' }] });
const no = (id: string): Record<string, unknown> => ({ id, verdict: 'нет', why: `Нет ${id}`, exceptions: [], evidence: [{ ...none, kind: 'searched', where: ['src'] }] });

const clean = (id: string): Record<string, unknown> => ({ id, outcome: 'не нашёл', places: [{ file: 'src/sum.ts', what: 'сложение' }], flaws: [], fixed: [], why: 'Просмотрел' });
const flaw = (id: string, harm = 'опасно', quote = 'export const quiet'): Record<string, unknown> => ({ ...clean(id), outcome: 'нашёл', flaws: [{ what: `Не защищено ${id}`, harm, file: 'src/sum.ts', line: 2, quote }] });
/** Подставной исполнитель: отвечает по списку проверок из вопроса. */
function fake(say: Say, more: { fail?: (ids: string[], n: number) => void; wait?: () => Promise<void>; attacks?: () => unknown[]; model?: string; hunt?: Say; failHunt?: (n: number) => void } = {}): Fake {
  const seen = new Map<string, number>();
  const asks: Asked = [];
  const hunts: Asked = [];
  return {
    id: 'claude', asks, hunts,
    status: async () => ({ id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true }),
    async ask(a): Promise<Reply> {
      const run = /Номер оценки: (\w+)/.exec(a.prompt)![1]!;
      const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
      const hunt = a.prompt.includes('Попробуй опровергнуть');
      (hunt ? hunts : asks).push({ ids, a });
      await more.wait?.();
      if (a.signal?.aborted) throw new RunnerError('stopped', 'Остановлено');
      const reply = (json: unknown): Reply => ({ json, model: more.model ?? 'claude-opus-5-5', ms: 5, usage: { input: 10, output: 5, usd: 0.01, turns: 2, cached: 4 } });
      if (hunt) {
        more.failHunt?.(hunts.length);
        return reply({ run, checks: ids.map((id) => ({ ...clean(id), ...more.hunt?.(id, hunts.length) })) });
      }
      if (ids.length === 0) return reply({ run, attacks: more.attacks?.() ?? [] });
      more.fail?.(ids, asks.length);
      return reply({ run, summary: 'Коротко о главном', unreleased: ids.includes('Р2') ? true : null, answers: ids.map((id) => { const n = (seen.get(id) ?? 0) + 1; seen.set(id, n); return say(id, n); }) });
    },
  };
}
const noGithub: Github = {
  status: async () => ({ state: 'missing', login: null }), read: async () => { throw new GithubError('noGh', 'нет gh'); }, repos: async () => [],
  repo: async () => { throw new GithubError('noGh', 'нет gh'); }, fetch: async () => { throw new GithubError('noGh', 'нет gh'); }, download: async () => undefined,
};

const open: Engine[] = [];
afterEach(async () => { for (const e of open.splice(0)) await e.close(); });
async function engine(claude: Runner, dataDir = tmp(), github: Github = noGithub): Promise<Engine & Quests & { dir: string }> {
  const e = await createEngine({ dataDir, programs, onState: () => undefined, runners: { claude }, github });
  open.push(e);
  await e.api.saveSettings({ net: false });
  return { ...e, ...quests(e.api), dir: dataDir };
}
const draft = (path: string, more: Partial<Draft> = {}): Draft => ({ name: 'Демо', about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path, remote: null }], ...more });
const until = async (f: () => Promise<boolean>): Promise<void> => { for (let i = 0; i < 3000 && !(await f()); i += 1) await new Promise((r) => setTimeout(r, 10)); };
const print = (d: string): string => g(d, 'status', '--porcelain', '-uall', '--ignored') + g(d, 'rev-parse', 'HEAD') + readFileSync(join(d, 'src/sum.ts'), 'utf8');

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
    expect(h.runs.at(-1)).toMatchObject({ reason: 'recheck', stats: [], input: 70 });
    // Исполнитель о расходе не сказал — пустой записи нет.
    f.ask = async () => { throw new RunnerError('failed', 'Обрыв связи'); };
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    expect((await e.view(id)).runs).toHaveLength(3);
  });
  it('сразу столько вопросов, сколько держит исполнитель, без его слова — три', async () => {
    for (const [atOnce, want] of [[undefined, 3], [11, 9]] as const) {
      // Десятая — «ИИ»: у продукта без модели на неё отвечает программа, вопроса нет.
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
    expect(KIT.of('ai').map((c) => [bare.h.answers[c.id]!.verdict, bare.h.answers[c.id]!.judge.by])).toEqual(Array.from({ length: 7 }, () => ['na', 'program']));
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
    expect(f.asks.filter((x) => x.ids.includes('Ц1'))[0]!.ids).toEqual(['Ц1', 'Ц7']);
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
    h.answers = { Б2: old('Б2', 'yes'), Т4: { ...old('Т4', 'yes'), judge: { by: 'user' }, before: old('Т4', 'yes') } };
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
    expect(v.answers['Б2']).toMatchObject({ verdict: 'unknown', gaps: ['requirements.txt: версии не закреплены: flask'], checkVersion: 2 });
    expect(v.answers['Т4']).toMatchObject({ verdict: 'yes', judge: { by: 'user' }, before: { verdict: 'no', why: expect.stringContaining('requirements.txt') as string } });
    expect(Object.keys(v.answers).sort()).toEqual(['Б2', 'Т4']);
    expect(v.changes).toMatchObject([{ stat: 'sec', from: 1, to: 0, note: 'Новые условия', items: [{ check: 'Б2', from: 'yes', to: 'unknown', cause: 'rules' }] }]);
    expect(f.asks).toEqual([]);
    await until(async () => readdirSync(join(one.dir, 'snapshots')).length === 0);
    expect(readdirSync(join(one.dir, 'snapshots'))).toEqual([]);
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
    expect(f.hunts.map((h) => h.ids)).toEqual([['И2', 'И7', 'И8']]);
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

describe('другие типы', () => {
  for (const type of HERO_TYPES.filter((t) => t !== 'app' && kitOf(t).of('tst').length > 0)) it(`${type}: спрашиваем только своё, готовность и бой есть, чужие ответы переживают перезапуск`, async () => {
    const d = repo(APP);
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
    const f = fake((id) => (id === 'А1' ? no(id) : yes(id)), { attacks: () => [{ title: 'Сумма неверна', file: 'src/sum.ts', before: 'a + b', after: 'a - b', hidden: true }] });
    const e = await engine(f);
    const kit = kitOf(type);
    const id = await e.api.addHero(draft(d, { type }));
    await e.api.assess(id, [...kit.assessed], BY, true);
    await e.idle();
    const asked = [...f.asks, ...f.hunts].flatMap((a) => a.ids);
    expect(asked.filter((x) => !kit.get(x))).toEqual([]);
    expect(asked).toContain(kit.checks.find((c) => c.by === 'model' && !KIT.get(c.id))!.id);
    const h = await e.view(id);
    expect(h.left).toBeNull();
    expect(h.ready.map((r) => r.stage)).toEqual(['me', 'circle', 'all']);
    expect(h.ready[2]!.level).toBe(h.level.level);
    expect(h.quests.some((q) => q.checks.includes('А1'))).toBe(true);
    expect(h.canRetype).toBe(false);
    await expect(e.api.updateHero(id, { type: 'app' })).rejects.toThrow('уже изучали');
    await e.api.trial(id, 6, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    expect((await e.view(id)).answers['К1']).toMatchObject({ verdict: 'yes' });
    // Прежняя программа не поймёт эти ответы и не должна их стереть.
    expect((JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as { version: number }).version).toBe(2);
    const was = (await e.view(id)).answers;
    await e.close();
    expect((await (await engine(f, e.dir)).view(id)).answers).toEqual(was);
  });
  for (const type of ['deck', 'doc'] as const) it(`${type}: шесть характеристик, без тестов и боя; герой переживает запуск, задание говорит словами документа`, async () => {
    const d = repo({ 'talk.pptx': pptx([{ title: 'Итог', text: ['Нужны 3 млн'], notes: 'Спросить решение' }]) });
    const quote = (id: string): Record<string, unknown> => ({ ...yes(id), evidence: [{ ...none, kind: 'quote', file: 'talk.pptx.md', line: 1, quote: 'Нужны 3 млн' }] });
    const kit = kitOf(type);
    const bad = kit.of('arc')[0]!.id;
    const f = fake((id) => (id === bad ? no(id) : quote(id)));
    const e = await engine(f);
    const id = await e.api.addHero(draft(d, { type }));
    await expect(e.api.assess(id, [...kit.assessed], BY, false)).rejects.toThrow('слайды и документы');
    await e.api.assess(id, [...kit.assessed], BY, true);
    await e.idle();
    const h = await e.view(id);
    expect(kit.stats).toEqual(['ui', 'sec', 'arm', 'arc', 'prt', 'use']);
    expect(h.left).toBeNull();
    expect(h.level.level).toBeGreaterThan(0);
    expect(f.asks[0]!.a.system).toContain('talk.pptx.md');
    expect([...f.asks, ...f.hunts].flatMap((x) => x.ids).filter((x) => !kit.get(x))).toEqual([]);
    expect(h.quests.map((q) => q.checks)).toEqual([[bad]]);
    expect(h.answers[kit.of('arc')[1]!.id]!.evidence[0]).toMatchObject({ file: 'talk.pptx.md', place: 'Слайд 1' });
    const seen = await e.api.preview(id, 'talk.pptx.md', h.answers[kit.of('arc')[1]!.id]!.evidence[0]!.line!);
    expect(seen.lines.join('\n')).toContain('> Нужны 3 млн');
    await expect(e.api.trial(id, 6, { command: 'npm test', install: null }, BY, true)).rejects.toThrow();
    await e.close();
    // Сменились условия одной проверки: после запуска она «неизвестно», остальное на месте.
    const file = join(e.dir, 'heroes', `${id}.json`);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Hero;
    raw.answers[bad]!.checkVersion = 0;
    writeFileSync(file, JSON.stringify(raw));
    const next = await (await engine(f, e.dir)).view(id);
    expect(next.answers[bad]).toMatchObject({ verdict: 'unknown', why: OUTDATED });
    expect(Object.keys(next.answers).sort()).toEqual(Object.keys(h.answers).sort());
  });

  it('согласие дано на код: со сменой типа его спросят заново', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    const h = { ...JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as Hero, readers: ['claude' as const] };
    retype(h, 'deck');
    expect([h.type, h.readers]).toEqual(['deck', []]);
  });

  it('тип меняется, пока героя не изучали; форма владельца остаётся', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.updateHero(id, { stage: 'me' });
    await e.api.saveUsage(id, { ...EMPTY_USAGE, weeks: 4, at: new Date().toISOString().slice(0, 10) });
    await e.api.updateHero(id, { type: 'web' });
    const h = await e.view(id);
    expect([h.type, h.canRetype, h.answers['Ц5']!.verdict]).toEqual(['web', true, 'yes']);
    await expect(e.api.updateHero(id, { type: 'game' as 'app' })).rejects.toThrow('Такого типа нет');
    expect((JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as { type: string }).type).toBe('web');
  });
});

describe('для кого продукт', () => {
  it('оцениваем только набор ступени; выше — спрашиваем только недостающее, прежние ответы на месте', async () => {
    const f = fake(yes);
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP), { stage: 'me' }));
    const me = kitFor({ type: 'app', stage: 'me' });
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
    await e.api.assess(id, [...kitFor(two).assessed], BY, true, true);
    await e.idle();
    const three = await e.view(id);
    const extra = f.asks.slice(before).flatMap((x) => x.ids);
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.filter((x) => !lacks.includes(x))).toEqual([]);
    expect(unasked(kitFor(three), three.answers)).toEqual([]);
    for (const x of me.checks) expect(three.answers[x.id]).toEqual(one.answers[x.id]);
    expect([three.runs.at(-1)!.missing, three.assessedAt, three.left]).toEqual([true, one.assessedAt, null]);
    await expect(e.api.assess(id, ['ui'], BY, true, true)).rejects.toThrow('Ответы есть на все');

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

  it('недостающее прервали: продолжение спрашивает только его, а на ступени ниже продолжать нечего', async () => {
    let limited = false;
    const f = fake(yes, { fail: (ids) => { if (limited && ids[0]!.startsWith('И')) throw new RunnerError('limit', 'Лимит исчерпан', 'до 18:00'); } });
    const e = await engine(f);
    const id = await e.api.addHero(draft(repo(APP), { stage: 'me' }));
    await e.api.assess(id, ['ui', 'sec'], BY, true);
    await e.idle();
    await e.api.updateHero(id, { stage: 'all' });
    limited = true;
    await e.api.assess(id, ['ui', 'sec'], BY, true, true);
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
});

describe('испытание', () => {
  const idea = (before: string, after: string, title = before) => ({ title, file: 'src/sum.ts', before, after, hidden: true });
  it('бой, пробитая атака, задание, защита и спор', async () => {
    const d = repo(APP);
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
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
      symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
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
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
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
  it('падающие тесты: боя нет, причина и задание есть', async () => {
    const d = repo({ ...APP, 'src/bad.test.ts': "import { expect, it } from 'vitest';\nit('сломан', () => expect(1).toBe(2));\n" });
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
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
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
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

it('у каждой проверки один источник ответа', () => {
  for (const id of ['Б1', 'И1', 'К6', 'А2']) expect(KIT.get(id)!.by).toMatch(/program|model|trial/);
  expect(KIT.of('tst').filter((c) => c.by === 'trial' && !c.reads).map((c) => c.id)).toEqual(['К1', 'К6']);
});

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
    expect(last(one)).toEqual({ at: expect.any(String) as string, stat: 'ui', from: null, to: 6, note: 'Оценка' });
    expect(one.answers['И8']!.base).toEqual({ [one.sources[0]!.id]: g(d, 'rev-parse', 'HEAD') });
    hunt = (id) => (id === 'И8' ? flaw(id) : {});
    commit(d, { 'src/sum.ts': `// заметка\n${APP['src/sum.ts']}` });
    expect(last(await study(e, id))).toMatchObject({ from: 6, to: 4, note: 'Оценка', code: 'touched', items: [{ check: 'И8', from: 'yes', to: 'no', cause: 'missed' }] });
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
    expect(last(await e.view(id))).toMatchObject({ from: 0, to: 2, note: 'Задание', code: 'touched', items: [{ check: 'И8', cause: 'code' }] });
    say = no;
    const asked = f.asks.length;
    const two = await study(e, id);
    expect(f.asks.slice(asked).map((x) => x.ids)).toContainEqual(['И8']);
    expect(two.answers['И8']!.second).toContain('подтвердило новый');
    expect(last(two)).toMatchObject({ from: 2, to: 0, code: 'same', items: [{ check: 'И8', from: 'yes', to: 'no', cause: 'again' }] });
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
    expect(back).toMatchObject({ from: 2, to: 0, items: [{ check: 'И8', cause: 'unsure' }] });
    expect(back.code).toBeUndefined();

    await e.api.addSource(id, { id: 'y', kind: 'folder', path: extra, remote: null });
    await e.api.assess(id, ['ui'], BY, true);
    await e.idle();
    const two = await e.view(id);
    await e.api.removeSource(id, two.sources[1]!.id);
    say = yes;
    const gone = last(await study(e, id));
    expect(gone.to).toBe(6);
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
    expect(last(await e.view(id))).toMatchObject({ from: 0, to: 2, note: 'Ваш ответ', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'said' }] });
    await e.api.undispute(id, 'И8');
    expect(last(await e.view(id))).toMatchObject({ from: 2, to: 0, items: [{ cause: 'said' }] });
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
    expect(last(await study(e, id))).toMatchObject({ from: 2, to: 0, code: 'touched', items: [{ check: 'И8', cause: 'code' }] });
  });

  it('одно задание сдвинуло две характеристики: у каждой своя запись, причина и свой код', () => {
    const a = (id: string, verdict: 'yes' | 'no'): Hero['answers'][string] => ({ id, verdict, why: '', evidence: [{ kind: 'quote', file: 'a.ts', status: 'verified' }], judge: { by: 'model', runner: 'claude', model: 'm', effort: 'high' }, at: '', checkVersion: 1 });
    const h = { type: 'app', stage: 'all', answers: Object.fromEntries([...KIT.of('sec'), ...KIT.of('stk')].map((c) => [c.id, a(c.id, 'no')])), changes: [], path: [], scenes: [], unreleased: false } as unknown as Hero;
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
    expect((await e.view(id)).changes.slice(-2)).toMatchObject([{ to: 4, items: [{ cause: 'said' }] }, { from: 4, to: 6, note: 'Задание', items: [{ check: 'И8', cause: 'proved' }] }]);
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
    expect(last(v)).toMatchObject({ from: 6, to: 4 });
  });

  it('форма не стирает запись о смене условий, поздний пересчёт с ней не склеивается', () => {
    const at = new Date().toISOString();
    const a = (id: string, why = ''): Hero['answers'][string] => ({ id, verdict: why ? 'unknown' : 'yes', why, evidence: [], judge: { by: 'program' }, at, checkVersion: 1 });
    const make = (): Hero => ({ type: 'app', stage: 'all', answers: Object.fromEntries(KIT.of('use').filter((c) => c.by !== 'owner').map((c) => [c.id, a(c.id)])), usage: null, changes: [], path: [], scenes: [], unreleased: false }) as unknown as Hero;
    const h = make();
    trackRules(h, () => { h.answers['Ц1'] = a('Ц1', OUTDATED); });
    const row = h.changes[0]!;
    setUsage(h, { ...EMPTY_USAGE, active: 50, from: 'Опрос', at: at.slice(0, 10) });
    expect(h.changes).toMatchObject([row, { note: 'С ваших слов', items: [{ check: 'Ц4', cause: 'form' }] }]);
    const late = make();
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
    h.changes.push({ at: 'x', stat: 'ui', from: 3, to: 6, note: 'Старая', items: 'мусор' as never }, 5 as never);
    put(e.dir, { [`heroes/${id}.json`]: JSON.stringify(h) });
    const two = await engine(fake(yes), e.dir);
    const v = await two.view(id);
    expect(v.changes).toHaveLength(3);
    expect(v.changes[1]).toEqual({ at: 'x', stat: 'ui', from: 3, to: 6, note: 'Старая' });
    expect(last(v)).toMatchObject({ from: 6, to: 5, note: 'Новые условия', items: [{ check: 'И2', from: 'yes', to: 'unknown', cause: 'rules' }] });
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
    const h = { type: 'app', stage: 'all', answers: Object.fromEntries(KIT.of('stk').map((c) => [c.id, a(c.id, 'yes')])), changes: [], path: [], scenes: [], unreleased: false } as unknown as Hero;
    const outdated = (): void => { h.answers['Т2'] = a('Т2', 'unknown', OUTDATED); h.answers['Т4'] = a('Т4', 'unknown', OUTDATED); };
    trackRules(h, outdated);
    expect(h.changes).toMatchObject([{ from: 10, to: 6 }]);
    apply(h, [a('Т2', 'yes'), a('Т4', 'no')], { scene: false, note: 'Пересчёт', title: '', rejoin: true });
    expect(h.changes).toMatchObject([{ from: 10, to: 8, note: 'Пересчёт', items: [{ check: 'Т4', from: 'yes', to: 'no', cause: 'rules' }] }]);
    trackRules(h, outdated);
    apply(h, [a('Т2', 'yes'), a('Т4', 'no')], { scene: false, note: 'Пересчёт', title: '', rejoin: true });
    expect(h.changes).toHaveLength(1);
  });
});
