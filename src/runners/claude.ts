import type { Programs } from '../platform/programs.ts';
import { withOwnDir } from '../platform/programs.ts';
import { run, tryRun } from '../platform/process.ts';
import { failure, LATE, UNFIT } from './failure.ts';
import { addUsage, count, EFFORTS, NO_USAGE, RunnerError, STEP_SEARCH, stepFile, type Ask, type Reply, type Runner, type RunnerStatus, type Usage } from './types.ts';

const NAME = 'Claude Code';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };

/** Файлы с секретами закрыты и правилами: снимок делается без них, это второй замок. */
const DENY = ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/*.pem)', 'Read(**/*.p12)', 'Read(**/*.key)'];

/**
 * Запреты. Если программа не знает хоть одного, запуск отменяется, а не идёт без него.
 * `--bare` не годится: он не видит вход по подписке.
 */
export const CLAUDE_LOCKS: readonly string[] = [
  '--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
  '--permission-prompts', 'none', '--tools', 'Read,Grep,Glob',
  '--settings', JSON.stringify({ disableAllHooks: true, permissions: { deny: DENY } }),
];
const FLAGS = [...CLAUDE_LOCKS.filter((f) => f.startsWith('--')), '--json-schema', '--effort', '--model', '--output-format'];

/**
 * Подключения аккаунта claude.ai исполнителю не нужны.
 * Кэш — на 5 минут: при входе по подписке программа пишет его на час, а это в 1,6 раза дороже. Каждое обращение срок продлевает, поэтому разговору хватает короткого.
 */
const CLAUDE_ENV = { ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTOUPDATER: '1', FORCE_PROMPT_CACHING_5M: '1' };

export function claudeArgs(a: Pick<Ask, 'system' | 'schema' | 'model' | 'effort'>): string[] {
  return ['-p', '--output-format', 'stream-json', '--verbose', ...CLAUDE_LOCKS,
    '--json-schema', JSON.stringify(a.schema), '--model', a.model, '--effort', a.effort, '--append-system-prompt', a.system];
}

/** Что читает исполнитель, по событию `tool_use`. */
function stepOf(e: Record<string, unknown>, dir: string): string | null {
  const content = isObj(e.message) && Array.isArray(e.message.content) ? e.message.content : [];
  for (const c of content) {
    if (!isObj(c) || c.type !== 'tool_use' || !isObj(c.input)) continue;
    if (typeof c.input.file_path === 'string') return stepFile(dir, c.input.file_path);
    // Список файлов — ещё не чтение и не поиск по коду.
    if (typeof c.input.pattern === 'string' && c.name !== 'Glob') return STEP_SEARCH;
  }
  return null;
}

/** Точное имя модели: та, что написала больше всего. */
function modelOf(result: Record<string, unknown>, fallback: string): string {
  if (!isObj(result.modelUsage)) return fallback;
  const list = Object.entries(result.modelUsage).map(([m, u]) => [m, isObj(u) && typeof u.outputTokens === 'number' ? u.outputTokens : 0] as const);
  return list.sort((x, y) => y[1] - x[1])[0]?.[0] ?? fallback;
}

/** Расход из итога или одного сообщения: поля у них общие. */
function usageOf(v: unknown): Usage {
  const u = isObj(v) ? v : {};
  const cached = count(u.cache_read_input_tokens);
  return { input: (count(u.input_tokens) ?? 0) + (cached ?? 0) + (count(u.cache_creation_input_tokens) ?? 0), output: count(u.output_tokens) ?? 0, usd: null, turns: null, cached };
}

export function createClaude(programs: Programs, extraEnv: Record<string, string> = {}): Runner {
  const env = async (file: string): Promise<Record<string, string>> => withOwnDir(await programs.env({ ...CLAUDE_ENV, ...extraEnv }), file);
  const known = new Map<string, Promise<string | null>>();

  /** Какого запрета не знает эта версия; спрашиваем один раз на программу. */
  const missingLock = (file: string, version: string): Promise<string | null> => {
    const key = `${file}@${version}`;
    let p = known.get(key);
    if (!p) {
      p = env(file).then((e) => tryRun(file, ['--help'], { env: e, timeoutMs: 20_000 })).then((r) => {
        if (r.code !== 0) { known.delete(key); return 'справка'; }
        return FLAGS.find((f) => !r.stdout.includes(f)) ?? null;
      });
      known.set(key, p);
    }
    return p;
  };

  const status = async (signal?: AbortSignal): Promise<RunnerStatus> => {
    const base: RunnerStatus = {
      id: 'claude', state: 'missing', version: null, pays: null, until: null, freeModel: true,
      note: 'Установите Claude Code и войдите в него командой claude в терминале',
      models: ['Opus', 'Sonnet', 'Haiku', 'Fable'].map((n) => ({ id: n.toLowerCase(), name: n, efforts: [...EFFORTS] })),
    };
    const file = await programs.find('claude');
    if (!file) return base;
    const e = await env(file);
    const o = { env: e, timeoutMs: 20_000, ...(signal ? { signal } : {}) };
    const [v, auth] = await Promise.all([
      tryRun(file, ['--version'], o),
      tryRun(file, ['auth', 'status'], o),
    ]);
    const version = /\d+\.\d+\.\d+/.exec(v.stdout)?.[0] ?? null;
    if (!version) return { ...base, note: 'Программа claude найдена, но не запускается' };
    const lock = await missingLock(file, version);
    if (lock) return { ...base, state: 'old', version, note: `Claude Code ${version} не знает нужного запрета (${lock}). Обновите его: claude update` };
    const a = parse(auth.stdout);
    if (!isObj(a) || a.loggedIn !== true) return { ...base, state: 'login', version, note: 'Откройте терминал, запустите claude и войдите командой /login' };
    return { ...base, state: 'ready', version, note: null, pays: /claude\.ai|oauth|subscription/i.test(String(a.authMethod)) ? 'subscription' : 'key' };
  };

  return {
    id: 'claude',
    status,
    async ask(a): Promise<Reply> {
      const file = await programs.find('claude');
      if (!file) throw new RunnerError('missing', 'Claude Code не найден');
      const e = await env(file);
      const version = /\d+\.\d+\.\d+/.exec((await tryRun(file, ['--version'], { env: e, timeoutMs: 20_000 })).stdout)?.[0] ?? '?';
      const lock = await missingLock(file, version);
      if (lock) throw new RunnerError('old', `Claude Code ${version} не знает нужного запрета (${lock}). Обновите его: claude update`);
      let init = a.model;
      let result: Record<string, unknown> | null = null;
      /**
       * Расход по сообщениям: итога у прерванного запуска нет. Одно сообщение приходит несколькими событиями.
       * `output` в них ещё неполный: у прерванного запуска это нижняя граница.
       */
      const said = new Map<string, Usage>();
      const spent = (): Usage | null => {
        // `num_turns` растёт и на каждом ответе инструмента: ответы модели считаем сами.
        const turns = said.size;
        const res = result as Record<string, unknown> | null;
        if (isObj(res?.usage)) return { ...usageOf(res.usage), usd: count(res.total_cost_usd), turns: turns || count(res.num_turns) };
        return turns > 0 ? { ...[...said.values()].reduce(addUsage), turns } : null;
      };
      const failed = (e: RunnerError): RunnerError => { const u = spent(); if (u && u.input + u.output > 0) e.usage = u; return e; };
      const r = await run(file, claudeArgs(a), {
        cwd: a.dir, env: e, stdin: a.prompt, timeoutMs: a.timeoutMs, ...(a.signal ? { signal: a.signal } : {}),
        onLine: (line, stream) => {
          if (stream !== 'out' || !line.startsWith('{')) return;
          const ev = parse(line);
          if (!isObj(ev)) return;
          if (ev.type === 'system' && typeof ev.model === 'string') init = ev.model;
          else if (ev.type === 'result') result = ev;
          else if (ev.type === 'assistant') {
            const step = stepOf(ev, a.dir);
            if (step) a.onStep?.(step);
            if (isObj(ev.message) && typeof ev.message.id === 'string' && isObj(ev.message.usage)) said.set(ev.message.id, usageOf(ev.message.usage));
          }
        },
      });
      if (r.stopped === 'signal' || a.signal?.aborted) throw failed(new RunnerError('stopped', 'Остановлено'));
      if (r.stopped === 'timeout') throw failed(new RunnerError('timeout', LATE));
      const res = result as Record<string, unknown> | null;
      if (!res) throw failed(failure(NAME, r.stderr || r.stdout));
      if (res.is_error === true) throw failed(failure(NAME, typeof res.result === 'string' && res.result ? res.result : JSON.stringify(res.errors ?? res.subtype ?? '')));
      const json = isObj(res.structured_output) ? res.structured_output : typeof res.result === 'string' ? parse(res.result) : undefined;
      if (!isObj(json)) throw failed(new RunnerError('format', UNFIT));
      return { json, model: modelOf(res, init), ms: r.ms, usage: spent() ?? { ...NO_USAGE, usd: count(res.total_cost_usd), turns: count(res.num_turns) } };
    },
  };
}
