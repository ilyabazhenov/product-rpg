import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createPrograms } from '../src/platform/programs.ts';
import { run, liveCount } from '../src/platform/process.ts';
import { CLAUDE_LOCKS, claudeArgs, createClaude } from '../src/runners/claude.ts';
import { codexArgs, codexLocks, createCodex } from '../src/runners/codex.ts';
import { failure, untilOf } from '../src/runners/failure.ts';
import { program, tmp } from './helpers.ts';

const HELP = `--restricted --safe-mode --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts --tools --settings --json-schema --effort --model --output-format`;
const ask = { dir: tmp(), system: 's', prompt: 'p', schema: { type: 'object' }, model: 'opus', effort: 'medium', timeoutMs: 20_000 };
const claude = (body: string, help = HELP, auth = '{"loggedIn":true,"authMethod":"claude.ai"}') => {
  const bin = tmp();
  program(bin, 'claude', `case "$1" in --version) echo "2.1.288 (Claude Code)";; --help) echo "${help}";; auth) echo '${auth}';; *) ${body};; esac`);
  return createClaude(createPrograms(bin));
};
const codex = (body: string, login = 'Logged in using ChatGPT') => {
  const bin = tmp();
  program(bin, 'codex', `case "$1" in --version) echo "codex-cli 0.162.1";; login) echo "${login}" >&2;; debug) echo '{"models":[{"slug":"m1","display_name":"M1","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"ultra"}]},{"slug":"m2","visibility":"hide"}]}';; exec) if [ "$2" = "--help" ]; then echo "--ignore-user-config --ignore-rules --strict-config --output-schema --ephemeral"; else ${body}; fi;; esac`);
  return createCodex(createPrograms(bin));
};
const noProgram = { find: async () => null, env: async () => ({}), refresh: () => undefined };

describe('Claude Code', () => {
  it('готов: вход по подписке, модели, версия', async () => {
    expect(await claude('true').status()).toMatchObject({ state: 'ready', pays: 'subscription', version: '2.1.288', freeModel: true });
  });
  it('нет программы, нет входа, старая версия', async () => {
    expect((await createClaude(noProgram).status()).state).toBe('missing');
    expect((await claude('true', HELP, '{"loggedIn":false}').status()).state).toBe('login');
    const old = claude('echo НЕ ДОЛЖЕН ЗАПУСТИТЬСЯ', HELP.replace('--restricted', ''));
    expect(await old.status()).toMatchObject({ state: 'old' });
    await expect(old.ask(ask)).rejects.toMatchObject({ kind: 'old' });
  });
  it('разбирает ответ, точную модель и расход', async () => {
    const r = await claude(`cat >/dev/null; echo '{"type":"system","model":"claude-opus-5-5"}'; echo '{"type":"result","is_error":false,"num_turns":6,"structured_output":{"a":1},"total_cost_usd":0.5,"usage":{"input_tokens":3,"cache_read_input_tokens":4,"output_tokens":5},"modelUsage":{"claude-haiku-5-5":{"outputTokens":1},"claude-opus-5-5":{"outputTokens":9}}}'`).ask(ask);
    expect(r).toMatchObject({ json: { a: 1 }, model: 'claude-opus-5-5', usage: { input: 7, output: 5, usd: 0.5, turns: 6, cached: 4 } });
  });
  it('расход прерванного запуска — по сообщениям, а с итогом — по итогу', async () => {
    const said = (id: string, input: number): string => `echo '${JSON.stringify({ type: 'assistant', message: { id, content: [], usage: { input_tokens: input, cache_read_input_tokens: 100, output_tokens: 2 } } })}'`;
    // Одно сообщение приходит двумя событиями: считаем его один раз.
    const lines = `cat >/dev/null; ${said('m1', 5)}; ${said('m1', 5)}; ${said('m2', 7)}`;
    await expect(claude(`${lines}; sleep 60`).ask({ ...ask, timeoutMs: 1500 })).rejects.toMatchObject({ kind: 'timeout', usage: { input: 212, output: 4, usd: null, turns: 2, cached: 200 } });
    // Модель называется в самом начале: у остановленного вопроса она тоже есть.
    await expect(claude(`cat >/dev/null; echo '{"type":"system","model":"claude-opus-5-5"}'; ${said('m1', 5)}; sleep 60`).ask({ ...ask, timeoutMs: 1500 })).rejects.toMatchObject({ kind: 'timeout', model: 'claude-opus-5-5' });
    await expect(claude(`${lines}; echo '{"type":"result","is_error":true,"result":"boom","num_turns":3,"total_cost_usd":0.2,"usage":{"input_tokens":20,"output_tokens":9}}'`).ask(ask)).rejects.toMatchObject({ usage: { input: 20, output: 9, usd: 0.2, turns: 2, cached: null } });
    await expect(claude('sleep 60').ask({ ...ask, timeoutMs: 1500 })).rejects.toMatchObject({ kind: 'timeout', usage: null });
    // Нет входа: сообщение есть, но без единого токена.
    await expect(claude(`cat >/dev/null; ${said('m1', 5).replace(/:(5|100|2)\b/g, ':0')}; echo '{"type":"result","is_error":true,"result":"Not logged in","num_turns":1,"usage":{"input_tokens":-3,"output_tokens":1e999}}'`).ask(ask)).rejects.toMatchObject({ kind: 'login', usage: null });
  });
  it('лимит узнаётся вместе со временем', async () => {
    const c = claude(`echo '{"type":"result","is_error":true,"result":"You have hit your limit · resets 3pm (Europe/Moscow)"}'; exit 1`);
    await expect(c.ask(ask)).rejects.toMatchObject({ kind: 'limit', until: untilOf('resets 3pm (Europe/Moscow)') });
  });
  it('ответ не по форме', async () => {
    await expect(claude(`echo '{"type":"result","is_error":false,"result":"просто текст"}'`).ask(ask)).rejects.toMatchObject({ kind: 'format' });
  });
  it('все запреты на месте, ключ из окружения не передаётся', async () => {
    const a = claudeArgs(ask);
    for (const l of CLAUDE_LOCKS) expect(a).toContain(l);
    expect(a[a.indexOf('--tools') + 1]).toBe('Read,Grep,Glob');
    process.env.ANTHROPIC_API_KEY = 'x';
    try { expect((await createPrograms().env()).ANTHROPIC_API_KEY).toBeUndefined(); } finally { delete process.env.ANTHROPIC_API_KEY; }
  });
  it('кэш короткий: часовой дороже, а разговор столько не длится', async () => {
    const r = await claude(`cat >/dev/null; echo "{\\"type\\":\\"result\\",\\"is_error\\":false,\\"structured_output\\":{\\"short\\":\\"$FORCE_PROMPT_CACHING_5M\\"}}"`).ask(ask);
    expect(r.json).toEqual({ short: '1' });
  });
  it('остановка и предел времени', async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1500);
    await expect(claude('sleep 60').ask({ ...ask, signal: stop.signal })).rejects.toMatchObject({ kind: 'stopped' });
    await expect(claude('sleep 60').ask({ ...ask, timeoutMs: 1500 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(liveCount()).toBe(0);
  });
});

describe('Codex', () => {
  it('готов: только видимые модели и известные усилия', async () => {
    expect(await codex('true').status()).toMatchObject({ state: 'ready', models: [{ id: 'm1', name: 'M1', efforts: ['low'] }] });
  });
  it('ход работы — словами: ни выражений, ни команд, ни служебных путей', async () => {
    const steps: string[] = [];
    const onStep = (x: string): void => void steps.push(x);
    const use = (input: object, name = 'Grep'): string => `echo '${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })}'`;
    await claude(`cat >/dev/null; ${use({ file_path: join(ask.dir, 'src/a.ts') })}; ${use({ pattern: 'a|b[0-9]+' })}; ${use({ pattern: '**/*.ts' }, 'Glob')}; echo '{"type":"result","is_error":false,"structured_output":{"a":1}}'`).ask({ ...ask, onStep });
    await codex(`cat >/dev/null; echo '{"type":"item.started","item":{"type":"command_execution","command":"rg -n foo"}}'; echo '{"type":"item.completed","item":{"type":"command_execution","command":"rg -n foo"}}'; echo '{"type":"item.completed","item":{"type":"agent_message","text":"{}"}}'; echo '{"type":"turn.completed","usage":{}}'`).ask({ ...ask, model: 'm1', onStep });
    expect(steps).toEqual(['src/a.ts', 'ищет по коду', 'ищет по коду']);
  });
  it('нет входа', async () => expect((await codex('true', 'Not logged in').status()).state).toBe('login'));
  it('разбирает ответ', async () => {
    const r = await codex(`cat >/dev/null; echo '{"type":"item.completed","item":{"type":"agent_message","text":"{\\"a\\":1}"}}'; echo '{"type":"turn.completed","usage":{"input_tokens":3,"cached_input_tokens":2,"output_tokens":4}}'`).ask({ ...ask, model: 'm1' });
    expect(r).toMatchObject({ json: { a: 1 }, model: 'm1', usage: { input: 3, output: 4, turns: null, cached: 2 } });
  });
  it('настоящая ошибка лимита даёт время и состояние', async () => {
    const c = codex(`echo '{"type":"turn.failed","error":{"message":"You have hit your usage limit. Visit the page or try again at Dec 29th, 2026 8:08 PM."}}'`);
    await expect(c.ask({ ...ask, model: 'm1' })).rejects.toMatchObject({ kind: 'limit', until: untilOf('try again at Dec 29th, 2026 8:08 PM') });
    expect(await c.status()).toMatchObject({ state: 'limit', until: untilOf('try again at Dec 29th, 2026 8:08 PM') });
  });
  it('права: читать только снимок, сеть закрыта, указания проекта не читаются', () => {
    const locks = codexLocks('/снимок').join(' ');
    expect(locks).toContain('"/снимок"="read"');
    expect(locks).toContain('"/private/tmp"="deny"');
    expect(locks).toContain('network.enabled=false');
    const a = codexArgs({ dir: '/d', model: 'm', effort: 'low' }, '/f');
    for (const x of ['project_doc_max_bytes=0', 'web_search="disabled"', '--ignore-user-config', '--strict-config']) expect(a).toContain(x);
  });
});

describe('ошибки и процессы', () => {
  it('понимает тексты программ', () => {
    expect(failure('X', 'Not logged in · Please run /login').kind).toBe('login');
    expect(failure('X', "error: unknown option '--restricted'").kind).toBe('old');
    expect(failure('X', 'boom').message).toMatch(/^X прервал работу\. .+ Он ответил: boom$/);
    const now = Date.parse('2026-12-20T10:00:00Z');
    expect(untilOf('resets 3pm (Europe/Moscow)', now)).toBe('2026-12-20T12:00:00.000Z');
    expect(untilOf('resets at 9:30am (Europe/Moscow)', now)).toBe('2026-12-21T06:30:00.000Z');
    expect(untilOf('try again at Dec 29th, 2026 8:08 PM (UTC)', now)).toBe('2026-12-29T20:08:00.000Z');
    expect(untilOf('resets Jan 2 at 1am (America/New_York)', now)).toBe('2027-01-02T06:00:00.000Z');
    expect(untilOf('Please try again in 2 hours 5 minutes.', now)).toBe('2026-12-20T12:05:00.000Z');
    expect(untilOf('usage limit reached|1798000000', now)).toBe('2026-12-23T04:26:40.000Z');
    expect(untilOf('resets soon', now)).toBeNull();
    expect(untilOf('resets 3pm (Нигде)', now)).toBe(untilOf('resets 3pm', now));
    expect(untilOf('ничего')).toBeNull();
  });
  it('остановка убирает и внуков', async () => {
    const tag = `31${process.pid}`;
    const stop = new AbortController();
    const p = run('/bin/sh', ['-c', `(trap '' TERM; sleep ${tag}) & sleep ${tag}`], { signal: stop.signal });
    setTimeout(() => stop.abort(), 300);
    expect((await p).stopped).toBe('signal');
    const left = await run('/usr/bin/pgrep', ['-f', `sleep ${tag}`]);
    expect(left.stdout).toBe('');
  });
  it('находит программу в своей папке первой', async () => {
    const bin = tmp();
    program(bin, 'claude', 'true');
    expect(await createPrograms(bin).find('claude')).toBe(join(bin, 'claude'));
    expect(await createPrograms(bin).find('нет-такой')).toBeNull();
  });
  it.runIf(process.platform === 'darwin')('git — настоящий, а не обёртка Xcode; нет Xcode — обёртка', async () => {
    try {
      vi.stubEnv('PATH', '/usr/bin:/bin'); vi.stubEnv('SHELL', '/usr/bin/false');
      const real = (await createPrograms().find('git'))!;
      expect(real).not.toBe('/usr/bin/git');
      expect((await run(real, ['--version'])).stdout).toBe((await run('/usr/bin/git', ['--version'])).stdout);
      vi.stubEnv('DEVELOPER_DIR', dirname(tmp()));
      expect(await createPrograms().find('git')).toBe('/usr/bin/git');
    } finally { vi.unstubAllEnvs(); }
  });
});
