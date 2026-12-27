import { describe, expect, it } from 'vitest';
import { CALLS, clientName, MODERN, offline, session, type Link } from '../src/mcp/protocol.ts';
import { toolsOf } from '../src/mcp/tools.ts';

const TOOLS = toolsOf('ru');

type Reply = { id: unknown; result?: Record<string, unknown> & { content?: { text: string }[]; isError?: boolean }; error?: { code: number; message: string; data?: Record<string, unknown> } } | null;
const META = 'io.modelcontextprotocol/';
const meta = (more: object = {}): object => ({ _meta: { [`${META}protocolVersion`]: MODERN, [`${META}clientCapabilities`]: {}, ...more } });

function open(call: Link['call'] = async (tool, args) => `${tool} ${JSON.stringify(args)}`): { ask: (method: string, params?: object, id?: unknown) => Promise<Reply>; line: (l: string) => Promise<Reply>; met: string[]; close: () => void } {
  const met: string[] = [];
  const s = session({ version: '9.9.9', lang: 'ru', call, met: (n) => { met.push(n); } });
  const line = (l: string): Promise<Reply> => s.take(l) as Promise<Reply>;
  return { met, line, close: () => s.close(), ask: (method, params, id = 1) => line(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })) };
}
const text = (r: Reply): string => r?.result?.content?.[0]?.text ?? '';

describe('MCP: прежние версии', () => {
  it('здоровается: знакомую версию повторяет, на незнакомую предлагает свою, а не ошибку', async () => {
    const s = open();
    const hi = (protocolVersion: unknown): Promise<Reply> => s.ask('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } });
    expect((await hi('2025-06-18'))?.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'productrpg', version: '9.9.9' } });
    for (const v of ['2025-11-25', '2025-03-26', '2024-11-05', '2099-01-01', 7, undefined]) expect((await hi(v))?.result).toMatchObject({ protocolVersion: '2025-11-25' });
    expect(s.met[0]).toBe('claude-code');
    expect(await s.line('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toBeNull();
  });
  it('отвечает и без приветствия: приложение могло перезапуститься посреди чата', async () => {
    const s = open();
    expect((await s.ask('tools/list'))?.result).toEqual({ tools: TOOLS });
    expect((await s.ask('ping'))?.result).toEqual({});
    expect((await s.ask('tools/call', { name: 'list_heroes' }))?.result).toEqual({ content: [{ type: 'text', text: 'list_heroes {}' }], isError: false });
    // Метка хода — не признак новой версии.
    expect((await s.ask('tools/call', { name: 'list_heroes', _meta: { progressToken: 1 } }))?.result).not.toHaveProperty('resultType');
  });
});

describe('MCP: версия 2026-07-28', () => {
  it('в каждом ответе есть обязательные поля', async () => {
    const s = open();
    const server = { [`${META}serverInfo`]: { name: 'productrpg', title: 'ProductRPG', version: '9.9.9' } };
    expect((await s.ask('server/discover', meta()))?.result).toMatchObject({ resultType: 'complete', supportedVersions: [MODERN, '2025-11-25', '2025-06-18'], capabilities: { tools: {} }, ttlMs: expect.any(Number) as number, cacheScope: 'public', _meta: server });
    expect((await s.ask('tools/list', meta()))?.result).toMatchObject({ resultType: 'complete', tools: TOOLS, ttlMs: expect.any(Number) as number, cacheScope: 'public', _meta: server });
    expect((await s.ask('tools/call', { name: 'list_heroes', ...meta({ [`${META}clientInfo`]: { name: 'codex' } }) }))?.result).toMatchObject({ resultType: 'complete', isError: false, _meta: server });
    expect(s.met).toEqual(['codex']);
  });
  it('незнакомая версия и пропавшие поля — ошибки по спецификации', async () => {
    const s = open();
    expect((await s.ask('tools/list', meta({ [`${META}protocolVersion`]: '1900-01-01' })))?.error).toMatchObject({ code: -32022, data: { supported: [MODERN, '2025-11-25', '2025-06-18'], requested: '1900-01-01' } });
    expect((await s.ask('server/discover'))?.error?.code).toBe(-32602);
    expect((await s.ask('tools/list', { _meta: { [`${META}protocolVersion`]: MODERN } }))?.error?.code).toBe(-32602);
    // `ping` и `initialize` в этой версии нет.
    for (const m of ['ping', 'initialize', 'resources/list']) expect((await s.ask(m, meta()))?.error?.code).toBe(-32601);
  });
});

describe('MCP: разбор', () => {
  it('испорченное и чужое не роняет подключение', async () => {
    const s = open();
    expect(await s.line('{"jsonrpc":')).toMatchObject({ id: null, error: { code: -32700 } });
    for (const l of ['[]', '1', 'null', '{"id":1,"method":"ping"}', '{"jsonrpc":"2.0","id":1}', '{"jsonrpc":"2.0","id":null,"method":"ping"}', '{"jsonrpc":"2.0","id":1.5,"method":"ping"}', '{"jsonrpc":"2.0","id":1,"method":"ping","params":[1]}']) expect((await s.line(l))?.error?.code, l).toBe(-32600);
    for (const m of ['resources/list', 'constructor', '__proto__']) expect((await s.ask(m))?.error?.code).toBe(-32601);
    expect(await s.line('{"jsonrpc":"2.0","id":1,"result":{}}')).toBeNull();
    expect(await s.line('{"jsonrpc":"2.0","method":"что-то"}')).toBeNull();
    expect((await s.ask('ping', undefined, 'а'))?.id).toBe('а');
  });
  it('незнакомый инструмент — ошибка протокола, неверный аргумент — ответ, который модель прочитает', async () => {
    const s = open();
    for (const name of ['drop_hero', 'constructor', undefined, 5]) expect((await s.ask('tools/call', { name }))?.error?.code).toBe(-32602);
    const bad: [string, unknown, string][] = [
      ['list_heroes', { hero: 'x' }, 'нет аргумента «hero»'], ['get_hero', { __proto__x: 1 }, 'нет аргумента'], ['get_hero', { toString: 'x' }, 'нет аргумента'], ['get_hero', { page: 0 }, 'от 1'], ['get_hero', { page: 1.5 }, 'целое число'],
      ['get_hero', { all: 'да' }, 'true или false'], ['get_hero', { stat: 'Польза' }, 'одно из'], ['get_task', {}, 'Нужен аргумент task'], ['get_task', { task: 'x'.repeat(101) }, 'не длиннее 100'], ['get_task', 'Б1', 'объектом'], ['get_task', null, 'объектом'],
    ];
    for (const [name, args, why] of bad) { const r = await s.ask('tools/call', { name, arguments: args }); expect(r?.result?.isError, why).toBe(true); expect(text(r)).toContain(why); }
    expect(text(await s.ask('tools/call', { name: 'get_hero', arguments: { stat: 'Стек', all: true, page: 2 } }))).toBe('get_hero {"stat":"Стек","all":true,"page":2}');
  });
  it('ошибка инструмента приходит текстом', async () => {
    const s = open(async () => { throw new Error('Такого героя нет'); });
    expect((await s.ask('tools/call', { name: 'list_heroes' }))?.result).toEqual({ content: [{ type: 'text', text: 'Такого героя нет' }], isError: true });
  });
  it('отмена и закрытие прерывают ожидание, ответа после них нет; лишний запрос не ждёт', async () => {
    const stopped: string[] = [];
    const s = open((_t, _a, signal) => new Promise((_ok, no) => { signal.addEventListener('abort', () => { stopped.push('стоп'); no(new Error('стоп')); }); }));
    const calls = Array.from({ length: CALLS }, (_, i) => s.ask('tools/call', { name: 'list_heroes' }, `n${i}`));
    expect(text(await s.ask('tools/call', { name: 'list_heroes' }, 'лишний'))).toContain('Слишком много запросов');
    expect((await s.ask('ping', undefined, 'n1'))?.error?.code).toBe(-32600);
    await s.line('{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"n0"}}');
    expect(await calls[0]).toBeNull();
    expect(stopped).toHaveLength(1);
    s.close();
    expect(await Promise.all(calls)).toEqual(calls.map(() => null));
  });
});

describe('MCP: инструменты', () => {
  it('имена постоянные, лишних полей не принимают; меняют что-то только трое, и это видно клиенту', () => {
    expect(TOOLS.map((t) => t.name)).toEqual(['list_heroes', 'get_hero', 'list_tasks', 'get_task', 'take_task', 'submit_task', 'dispute_finding']);
    expect(TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => [t.name, t.annotations.destructiveHint])).toEqual([['take_task', false], ['submit_task', false], ['dispute_finding', false]]);
    for (const t of TOOLS) { expect(t.inputSchema.additionalProperties).toBe(false); expect(t.description.length).toBeGreaterThan(40); }
  });
  it('без приложения список английский, а вызов объясняет, что сделать, сразу на двух языках', () => {
    const o = offline('1.2.3') as { legacy: Record<string, unknown>; closed: { legacy: unknown; modern: unknown } };
    expect(o.legacy['tools/list']).toEqual({ tools: toolsOf('en') });
    expect(o.closed.legacy).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/открыть ProductRPG.+open ProductRPG/) as string }] });
    expect(o.closed.modern).toMatchObject({ isError: true, resultType: 'complete' });
    // Связь оборвалась посреди сдачи: «закрыта, повторите» было бы неправдой.
    expect(o).toMatchObject({ acts: ['take_task', 'submit_task', 'dispute_finding'], cut: { legacy: { isError: true, content: [{ text: expect.stringMatching(/через get_task.+with get_task/) as string }] }, modern: { resultType: 'complete' } } });
  });
  it('имя агента очищено', () => {
    expect(clientName({ name: ' a\u001b[31m\nb\u202E ', title: '' })).toBe('a [31m b');
    expect(clientName({ name: 'x'.repeat(500) })).toHaveLength(60);
    for (const v of [null, 'x', {}, { name: 5 }, { name: '\n' }]) expect(clientName(v)).toBeNull();
  });
});
