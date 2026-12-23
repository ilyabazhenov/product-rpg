import type { Reply, Runner } from '../src/runners/types.ts';

const none = { file: null, line: null, quote: null, commit: null, command: null, output: null, date: null, url: null, where: null };

/** Подставной исполнитель: `bad` — что не выполнено, остальное доказано. `hold` держит ответ. */
export interface Fake extends Runner { bad: Set<string>; hold: Promise<void> | null; /** Сколько раз спросили. */ asked: number }
export function fake(...bad: string[]): Fake {
  const f: Fake = {
    id: 'claude', bad: new Set(bad), hold: null, asked: 0,
    status: async () => ({ id: 'claude', state: 'ready', version: '1', pays: 'subscription', note: null, until: null, models: [], freeModel: true }),
    async ask(a): Promise<Reply> {
      f.asked += 1;
      if (f.hold) await Promise.race([f.hold, new Promise((r) => a.signal?.addEventListener('abort', r))]);
      const run = /Номер оценки: (\w+)/.exec(a.prompt)![1]!;
      const ids = [...a.prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]!);
      const json = a.prompt.includes('Попробуй опровергнуть')
        ? { run, checks: ids.map((id) => ({ id, outcome: 'не нашёл', places: [{ file: 'src/a.ts', what: 'код' }], flaws: [], fixed: [], why: 'Просмотрел' })) }
        : { run, summary: 'Коротко', unreleased: null, answers: ids.map((id) => (f.bad.has(id) ? { id, verdict: 'нет', why: `Нет ${id}`, exceptions: [], evidence: [{ ...none, kind: 'searched', where: ['src'] }] } : { id, verdict: 'да', why: `Есть ${id}`, exceptions: [], evidence: [{ ...none, kind: 'quote', file: 'src/a.ts', line: 1, quote: 'export const a' }] })) };
      return { json, model: 'claude-opus-5-5', ms: 5, usage: { input: 1, output: 1, usd: 0, turns: 1, cached: 0 } };
    },
  };
  return f;
}
