import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeDir } from '../platform/files.ts';
import type { Programs } from '../platform/programs.ts';
import { withOwnDir } from '../platform/programs.ts';
import { run, tryRun } from '../platform/process.ts';
import { failure } from './failure.ts';
import { count, EFFORTS, NO_USAGE, RunnerError, STEP_SEARCH, type Ask, type ModelOption, type Reply, type Runner, type RunnerStatus, type Usage } from './types.ts';

const NAME = 'Codex';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };
const q = (s: string): string => JSON.stringify(s);

/** Всё, кроме чтения командами оболочки, выключено поимённо: `--ignore-user-config` не трогает включённое по умолчанию. */
const OFF = ['plugins', 'apps', 'hooks', 'multi_agent', 'view_image', 'image_generation', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use', 'skill_mcp_dependency_install'];

/**
 * Свой профиль прав: читать можно только снимок, писать и ходить в сеть нельзя.
 * `--sandbox read-only` не годится: он ограничивает запись, а не чтение.
 * `:minimal` открывает временные папки, поэтому они закрыты отдельно.
 */
export function codexLocks(dir: string): string[] {
  const rules = [':minimal', dir].map((p) => `${q(p)}="read"`);
  const deny = ['/private/tmp', '/private/var/folders', `${dir}/**/.env`, `${dir}/**/.env.*`, `${dir}/**/*.pem`, `${dir}/**/*.key`].map((p) => `${q(p)}="deny"`);
  return ['-c', 'default_permissions="prpg"', '-c', `permissions.prpg.filesystem={${[...deny, ...rules].join(',')}}`, '-c', 'permissions.prpg.network.enabled=false'];
}

export function codexArgs(a: Pick<Ask, 'dir' | 'model' | 'effort'>, schemaFile: string): string[] {
  return ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--strict-config', '--skip-git-repo-check', '-C', a.dir,
    ...codexLocks(a.dir), '-c', 'project_doc_max_bytes=0', '-c', 'web_search="disabled"', '-c', 'approval_policy="never"',
    ...OFF.flatMap((f) => ['--disable', f]),
    '-m', a.model, '-c', `model_reasoning_effort=${q(a.effort)}`, '--output-schema', schemaFile, '-'];
}

/** Ошибка хода: сообщение бывает вложенным JSON. */
function reason(v: unknown): string | null {
  if (typeof v !== 'string') return isObj(v) ? reason(v.message) : null;
  const inner = parse(v);
  return isObj(inner) ? reason(inner.error) ?? reason(inner.message) ?? v : v;
}

/** Лимит узнаём только из ответа: отдельной команды нет. Помним до следующего удачного запуска. */
let lastLimit: { at: number; until: string | null } | null = null;
const LIMIT_MEMORY = 6 * 3_600_000;

export function createCodex(programs: Programs, extraArgs: readonly string[] = [], extraEnv: Record<string, string> = {}): Runner {
  const env = async (file: string): Promise<Record<string, string>> => withOwnDir(await programs.env(extraEnv), file);

  async function models(file: string, e: Record<string, string>): Promise<ModelOption[]> {
    const r = await tryRun(file, ['debug', 'models'], { env: e, timeoutMs: 20_000 });
    const d = parse(r.stdout);
    const list = isObj(d) && Array.isArray(d.models) ? d.models : Array.isArray(d) ? d : [];
    return list.filter(isObj).filter((m) => m.visibility === 'list' && typeof m.slug === 'string').map((m) => ({
      id: m.slug as string,
      name: typeof m.display_name === 'string' ? m.display_name : m.slug as string,
      efforts: (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [])
        .map((x) => (isObj(x) ? x.effort : x)).filter((x): x is string => typeof x === 'string' && EFFORTS.includes(x)),
    }));
  }

  return {
    id: 'codex',
    async status(): Promise<RunnerStatus> {
      const base: RunnerStatus = {
        id: 'codex', state: 'missing', version: null, pays: null, until: null, models: [], freeModel: false,
        note: 'Установите Codex и войдите в него командой codex login',
      };
      const file = await programs.find('codex');
      if (!file) return base;
      const e = await env(file);
      const [v, auth, list, help] = await Promise.all([
        tryRun(file, ['--version'], { env: e, timeoutMs: 20_000 }),
        tryRun(file, ['login', 'status'], { env: e, timeoutMs: 20_000 }),
        models(file, e),
        tryRun(file, ['exec', '--help'], { env: e, timeoutMs: 20_000 }),
      ]);
      const version = /\d+\.\d+\.\d+/.exec(v.stdout)?.[0] ?? null;
      if (!version) return { ...base, note: 'Программа codex найдена, но не запускается' };
      const lock = ['--ignore-user-config', '--ignore-rules', '--strict-config', '--output-schema', '--ephemeral'].find((f) => !help.stdout.includes(f));
      const found = { ...base, version, models: list, freeModel: list.length === 0 };
      if (lock) return { ...found, state: 'old', note: `Codex ${version} не знает нужного запрета (${lock}). Обновите его` };
      const said = auth.stdout + auth.stderr;
      if (auth.code !== 0 || !/logged in/i.test(said) || /not logged in/i.test(said)) return { ...found, state: 'login', note: 'Откройте терминал и выполните codex login' };
      const pays = /api key/i.test(said) ? 'key' as const : 'subscription' as const;
      if (lastLimit && Date.now() - lastLimit.at < LIMIT_MEMORY) return { ...found, state: 'limit', pays, until: lastLimit.until, note: 'Лимит Codex исчерпан' };
      return { ...found, state: 'ready', pays, note: null };
    },
    async ask(a): Promise<Reply> {
      const file = await programs.find('codex');
      if (!file) throw new RunnerError('missing', 'Codex не найден');
      const tmp = await mkdtemp(join(tmpdir(), 'prpg-form-'));
      try {
        const schema = join(tmp, 'form.json');
        await writeFile(schema, JSON.stringify(a.schema));
        let last: string | null = null;
        let error: string | null = null;
        // Codex считает ходом весь вопрос, а ответы модели внутри него не называет: `turns` неизвестно.
        const usage: Usage = { ...NO_USAGE };
        // Расход Codex называет только в конце: у остановленного запуска его нет.
        const failed = (e: RunnerError): RunnerError => { if (usage.input > 0) e.usage = usage; return e; };
        const r = await run(file, [...codexArgs(a, schema).slice(0, -1), ...extraArgs, '-'], {
          cwd: a.dir, env: await env(file), stdin: `${a.system}\n\n${a.prompt}`, timeoutMs: a.timeoutMs, ...(a.signal ? { signal: a.signal } : {}),
          onLine: (line, stream) => {
            const ev = stream === 'out' && line.startsWith('{') ? parse(line) : undefined;
            if (!isObj(ev)) return;
            const item = isObj(ev.item) ? ev.item : null;
            if (item?.type === 'agent_message' && typeof item.text === 'string') last = item.text;
            // У команды два события, начало и конец: шаг один.
            else if (ev.type === 'item.started' && item?.type === 'command_execution' && typeof item.command === 'string') a.onStep?.(STEP_SEARCH);
            if (ev.type === 'turn.failed') error = reason(ev.error) ?? 'ход не завершён';
            else if (ev.type === 'error') error = reason(ev.message);
            if (ev.type === 'turn.completed' && isObj(ev.usage)) {
              error = null;
              usage.input += count(ev.usage.input_tokens) ?? 0;
              usage.output += count(ev.usage.output_tokens) ?? 0;
              const cached = count(ev.usage.cached_input_tokens);
              if (cached !== null) usage.cached = (usage.cached ?? 0) + cached;
            }
          },
        });
        if (r.stopped === 'signal' || a.signal?.aborted) throw failed(new RunnerError('stopped', 'Остановлено'));
        if (r.stopped === 'timeout') throw failed(new RunnerError('timeout', 'Исполнитель не ответил вовремя'));
        if (error !== null || last === null) {
          const f = failure(NAME, error ?? (r.stderr || r.stdout));
          if (f.kind === 'limit') lastLimit = { at: Date.now(), until: f.until };
          throw failed(f);
        }
        lastLimit = null;
        const json = parse(last);
        if (!isObj(json)) throw failed(new RunnerError('format', 'Ответ не по форме'));
        return { json, model: a.model, ms: r.ms, usage };
      } finally { await removeDir(tmp); }
    },
  };
}
