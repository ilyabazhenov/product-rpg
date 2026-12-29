import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Draft, Effort } from '../src/contract/state.ts';
import { createEngine, type Engine } from '../src/app/engine.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { RunnerError, type Ask, type Reply, type Runner } from '../src/runners/types.ts';
import { GithubError, type Github } from '../src/sources/github.ts';
import { g, tmp } from './helpers.ts';
import { quests, type Quests } from './quests.ts';

export const programs = createPrograms();
export const BY: Effort = { runner: 'claude', model: 'opus', effort: 'high' };
export const APP = {
  'package.json': '{"type":"module","name":"demo","productName":"Демо","dependencies":{},"scripts":{"test":"vitest run"}}',
  '.gitignore': 'node_modules\n.env\n', 'CLAUDE.md': '# Правила\n\nЗапуск тестов: `npm test`.\n',
  'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const quiet = (a: number): number => a * 2;\n',
  'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { quiet, sum } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\nit('молчит', () => { quiet(1); });\n",
};

type Asked = { ids: string[]; a: Ask }[];
/** `hunts` — вопросы «попробуй опровергнуть», `rechecks` — перепроверка «опасно»: обе отдельно от обычных. */
export interface Fake extends Runner { asks: Asked; hunts: Asked; rechecks: Ask[]; /** «Нарушение ли это» о новой находке на прежнем коде. */ confirms: Ask[]; /** Разбор изменений: какие ответы задела правка. */ sifts: Asked; /** Что исправить первым. */ picks: Ask[] }
export type Say = (id: string, n: number) => Record<string, unknown>;
export const none = { file: null, line: null, quote: null, commit: null, command: null, output: null, date: null, url: null, where: null };
export const yes = (id: string): Record<string, unknown> => ({ id, verdict: 'да', why: `Есть ${id}`, exceptions: [], evidence: [{ ...none, kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum' }] });
export const no = (id: string): Record<string, unknown> => ({ id, verdict: 'нет', why: `Нет ${id}`, exceptions: [], evidence: [{ ...none, kind: 'searched', where: ['src'] }] });

export const clean = (id: string): Record<string, unknown> => ({ id, outcome: 'не нашёл', places: [{ file: 'src/sum.ts', what: 'сложение' }], flaws: [], fixed: [], why: 'Просмотрел' });
export const flaw = (id: string, harm = 'опасно', quote = 'export const quiet'): Record<string, unknown> => ({ ...clean(id), outcome: 'нашёл', flaws: [{ what: `Не защищено ${id}`, harm, file: 'src/sum.ts', line: 2, quote }] });
/** Слова `harm` в тестах короче двух ответов о важности: «опасно» — потеря в обычной работе, «неопасно» — помеха. */
export const rated = (f: unknown): unknown => {
  const { harm, ...x } = f as Record<string, unknown>;
  return harm === undefined || 'way' in x ? x : { ...x, way: 'обычная работа', cost: harm === 'опасно' ? 'потеря' : 'помеха', story: x.story ?? 'Вы закрыли программу и потеряли запись.' };
};
export const inWords = (json: unknown): unknown => {
  const j = json as { checks?: { flaws?: unknown[] }[]; findings?: unknown[] };
  return { ...j, ...(j.checks ? { checks: j.checks.map((c) => ({ ...c, ...(c.flaws ? { flaws: c.flaws.map(rated) } : {}) })) } : {}), ...(j.findings ? { findings: j.findings.map(rated) } : {}) };
};
/** Ответ перепроверки на одну находку. Без указаний опасность подтверждается. */
export const still = (n: number): Record<string, unknown> => ({ n, harm: 'опасно', why: 'Запись пропадёт', file: 'src/sum.ts', line: 2, quote: 'export const quiet' });
export const calm = (n: number): Record<string, unknown> => ({ ...still(n), harm: 'неопасно', why: 'Есть отмена', line: 1, quote: 'export const sum' });
/** Подставной исполнитель: отвечает по списку проверок из вопроса. */
export function fake(say: Say, more: { /** Какие места выбрать первыми; без указаний — первое. Не список — ответ целиком. */ pick?: (prompt: string, n: number) => unknown; /** Какие ответы задела правка; без указаний — никакие. */ sift?: (ids: string[], n: number) => unknown; fail?: (ids: string[], n: number) => void; wait?: () => Promise<void>; attacks?: () => unknown[]; model?: string; hunt?: Say; failHunt?: (n: number) => void; /** Перепроверка: одна находка из вопроса и её номер. */ recheck?: (text: string, n: number) => Record<string, unknown> | null; failRecheck?: (n: number) => void; /** Без указаний находка подтверждается. */ confirm?: (text: string, n: number) => Record<string, unknown> | null; failConfirm?: (n: number) => void; /** Продолжает разговор, как исполнитель по API: что ответит на замечание к поиску. */ fix?: (note: string, run: string) => unknown } = {}): Fake {
  const seen = new Map<string, number>();
  const asks: Asked = [];
  const hunts: Asked = [];
  const rechecks: Ask[] = [];
  const confirms: Ask[] = [];
  const sifts: Asked = [];
  const picks: Ask[] = [];
  return {
    id: 'claude', asks, hunts, rechecks, confirms, sifts, picks,
    status: async () => ({ id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true }),
    async ask(a): Promise<Reply> {
      const run = /Номер оценки: (\w+)/.exec(a.prompt)![1]!;
      const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
      const hunt = a.prompt.includes('Попробуй опровергнуть');
      const again = a.kind === 'danger' && a.prompt.includes('Перепроверь каждую находку');
      const sure = a.kind === 'confirm' && a.prompt.includes('Нарушение ли это?');
      if (a.kind === 'pick') picks.push(a); else if (a.kind === 'sift') sifts.push({ ids, a }); else if (sure) confirms.push(a); else if (again) rechecks.push(a); else (hunt ? hunts : asks).push({ ids, a });
      await more.wait?.();
      if (a.signal?.aborted) throw new RunnerError('stopped', 'Остановлено');
      const reply = (json: unknown): Reply => ({ json: inWords(json), model: more.model ?? 'claude-opus-5-5', ms: 5, usage: { input: 10, output: 5, usd: 0.01, turns: 2, cached: 4 } });
      if (a.kind === 'pick') { const n = await more.pick?.(a.prompt, picks.length); return reply(Array.isArray(n) || n === undefined ? { run, picks: n ?? [1] } : n); }
      if (a.kind === 'sift') return reply(more.sift?.(ids, sifts.length) ?? { run, touched: [] });
      if (again) {
        more.failRecheck?.(rechecks.length);
        const list = a.prompt.split(/^Находка \d+\. /m).slice(1);
        return reply({ run, findings: list.flatMap((t, i) => (more.recheck ? more.recheck(t, i + 1) ?? [] : still(i + 1))) });
      }
      if (sure) {
        more.failConfirm?.(confirms.length);
        return reply({ run, findings: a.prompt.split(/^Находка \d+\. /m).slice(1).flatMap((t, i) => (more.confirm ? more.confirm(t, i + 1) ?? [] : { ...still(i + 1), verdict: 'нарушение' })) });
      }
      if (hunt) {
        more.failHunt?.(hunts.length);
        const first = reply({ run, checks: ids.map((id) => ({ ...clean(id), ...more.hunt?.(id, hunts.length) })) });
        const note = more.fix && a.review ? await a.review(first.json) : null;
        return note === null ? first : { ...first, json: inWords(more.fix!(note, run)), fix: { usage: { input: 3, output: 2, usd: null, turns: 1, cached: 1 }, ms: 1 } };
      }
      if (ids.length === 0) return reply({ run, attacks: more.attacks?.() ?? [] });
      more.fail?.(ids, asks.length);
      return reply({ run, summary: 'Коротко о главном', unreleased: ids.includes('Р2') ? true : null, answers: ids.map((id) => { const n = (seen.get(id) ?? 0) + 1; seen.set(id, n); return say(id, n); }) });
    },
  };
}
export const noGithub: Github = {
  status: async () => ({ state: 'missing', login: null }), read: async () => { throw new GithubError('noGh', 'нет gh'); }, repos: async () => [],
  repo: async () => { throw new GithubError('noGh', 'нет gh'); }, fetch: async () => { throw new GithubError('noGh', 'нет gh'); }, download: async () => undefined,
};

export const open: Engine[] = [];
/** Каждый файл проверок зовёт после теста: `afterEach(closeAll)`. */
export const closeAll = async (): Promise<void> => { for (const e of open.splice(0)) await e.close(); };
export async function engine(claude: Runner, dataDir = tmp(), github: Github = noGithub): Promise<Engine & Quests & { dir: string }> {
  const e = await createEngine({ dataDir, programs, onState: () => undefined, runners: { claude }, github });
  open.push(e);
  await e.api.saveSettings({ net: false });
  return { ...e, ...quests(e.api), dir: dataDir };
}
export const draft = (path: string, more: Partial<Draft> = {}): Draft => ({ name: 'Демо', about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path, remote: null }], ...more });
export const until = async (f: () => Promise<boolean>): Promise<void> => { for (let i = 0; i < 3000 && !(await f()); i += 1) await new Promise((r) => setTimeout(r, 10)); };
export const print = (d: string): string => g(d, 'status', '--porcelain', '-uall', '--ignored') + g(d, 'rev-parse', 'HEAD') + readFileSync(join(d, 'src/sum.ts'), 'utf8');
