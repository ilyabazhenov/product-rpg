import { INSTRUCTIONS, readArgs, TOOLS, type Args } from './tools.ts';

/**
 * MCP поверх строк JSON. Версий две: новая несёт свой номер в каждом запросе, прежние здороваются через `initialize`.
 * Приветствия не помним: приложение могло перезапуститься посреди чата, и второй раз клиент не поздоровается.
 */
export const MODERN = '2026-07-28';
export const LEGACY: readonly string[] = ['2025-11-25', '2025-06-18'];
const VERSIONS = [MODERN, ...LEGACY];
const META = 'io.modelcontextprotocol/';
/** Список инструментов меняется только с новой версией программы. */
const CACHE = { ttlMs: 3_600_000, cacheScope: 'public' };
/** Сколько инструментов одно подключение зовёт одновременно. */
export const CALLS = 8;
const CLIENT_MAX = 60;

type Obj = Record<string, unknown>;
type Id = string | number;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const answer = (id: Id, result: Obj): Obj => ({ jsonrpc: '2.0', id, result });
const refuse = (id: Id | null, code: number, message: string, data?: Obj): Obj => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
export const said = (text: string, isError = false): Obj => ({ content: [{ type: 'text', text }], isError });

const capabilities = { tools: {} };
const info = (version: string): Obj => ({ name: 'productrpg', title: 'ProductRPG', version });
const modern = (result: Obj, version: string): Obj => ({ resultType: 'complete', ...result, _meta: { [`${META}serverInfo`]: info(version) } });

/** Ответы, которым данные героев не нужны. Их же `productrpg-mcp` даёт сам, когда приложение закрыто. */
export function fixed(version: string): { legacy: Record<string, Obj>; modern: Record<string, Obj> } {
  return {
    legacy: { initialize: { protocolVersion: LEGACY[0], capabilities, serverInfo: info(version), instructions: INSTRUCTIONS }, ping: {}, 'tools/list': { tools: TOOLS } },
    modern: {
      'server/discover': modern({ supportedVersions: VERSIONS, capabilities, instructions: INSTRUCTIONS, ...CACHE }, version),
      'tools/list': modern({ tools: TOOLS, ...CACHE }, version),
    },
  };
}

/** Файл рядом с `productrpg-mcp`: что отвечать без приложения. */
export const offline = (version: string): Obj => ({ versions: VERSIONS, ...fixed(version), closed: alone(CLOSED, version), acts: TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), cut: alone(CUT, version) });
const alone = (text: string, version: string): Obj => ({ legacy: said(text, true), modern: modern(said(text, true), version) });
export const CLOSED = 'ProductRPG закрыта или доступ для агентов выключен. Попросите человека открыть ProductRPG и включить «Настройки → Агенты → Доступ для агентов», потом повторите.';
/** Связь оборвалась посреди действия: выполнилось ли оно, неизвестно. */
const CUT = 'Связь с ProductRPG прервалась, и задание могло уже начаться или уйти на проверку. Когда программа снова откроется, проверьте через get_task, прежде чем повторять.';

/** Имя агент называет сам: показываем его, но ничего по нему не решаем. */
export function clientName(v: unknown): string | null {
  const name = isObj(v) ? [v.title, v.name].find((x) => typeof x === 'string' && x.trim() !== '') : undefined;
  const clean = typeof name === 'string' ? name.slice(0, 1000).replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, CLIENT_MAX).trim() : '';
  return clean || null;
}

export interface Link {
  version: string;
  /** Выполнить инструмент; ошибка — текстом для агента. */
  call(tool: string, args: Args, signal: AbortSignal): Promise<string>;
  /** Агент назвал себя. */
  met(name: string): void;
}
export interface Session {
  /** Ответ на строку; null — отвечать нечего. */
  take(line: string): Promise<Obj | null>;
  /** Подключение закрылось: ожидания прерываем. */
  close(): void;
}

export function session(link: Link): Session {
  const now = new Map<Id, AbortController>();
  const ready = fixed(link.version);

  async function call(id: Id, params: Obj, wrap: (r: Obj) => Obj): Promise<Obj | null> {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return refuse(id, -32602, `Unknown tool: ${String(params.name).slice(0, 100)}`);
    const read = readArgs(tool, params.arguments);
    if ('error' in read) return answer(id, wrap(said(read.error, true)));
    if (now.size >= CALLS) return answer(id, wrap(said(`Слишком много запросов сразу: не больше ${CALLS}. Дождитесь ответов`, true)));
    const stop = new AbortController();
    now.set(id, stop);
    try {
      const text = await link.call(tool.name, read.args, stop.signal);
      return stop.signal.aborted ? null : answer(id, wrap(said(text)));
    } catch (e) { return stop.signal.aborted ? null : answer(id, wrap(said(e instanceof Error ? e.message : String(e), true))); } finally { now.delete(id); }
  }

  return {
    async take(line) {
      let m: unknown;
      try { m = JSON.parse(line); } catch { return refuse(null, -32700, 'Parse error'); }
      if (!isObj(m)) return refuse(null, -32600, 'Invalid Request');
      const { id, method } = m;
      // Ответ нам: мы ни о чём не спрашивали.
      if (method === undefined && ('result' in m || 'error' in m)) return null;
      const known = typeof id === 'string' || Number.isInteger(id);
      if (m.jsonrpc !== '2.0' || typeof method !== 'string' || ('id' in m && !known) || (m.params !== undefined && !isObj(m.params))) return refuse(known ? id as Id : null, -32600, 'Invalid Request');
      const params = (m.params ?? {}) as Obj;
      if (!('id' in m)) {
        if (method === 'notifications/cancelled') now.get(params.requestId as Id)?.abort();
        return null;
      }
      const key = id as Id;
      if (now.has(key)) return refuse(key, -32600, 'Request id is already in use');
      const meta = isObj(params._meta) ? params._meta : {};
      if (method !== 'server/discover' && !Object.keys(meta).some((k) => k.startsWith(META))) {
        if (method === 'tools/call') return call(key, params, (r) => r);
        const r = Object.hasOwn(ready.legacy, method) ? ready.legacy[method]! : null;
        if (!r) return refuse(key, -32601, `Method not found: ${method.slice(0, 100)}`);
        if (method !== 'initialize') return answer(key, r);
        const name = clientName(params.clientInfo);
        if (name) link.met(name);
        return answer(key, LEGACY.includes(params.protocolVersion as string) ? { ...r, protocolVersion: params.protocolVersion } : r);
      }
      const version = meta[`${META}protocolVersion`];
      if (typeof version !== 'string' || !isObj(meta[`${META}clientCapabilities`])) return refuse(key, -32602, `Missing required _meta: ${META}protocolVersion, ${META}clientCapabilities`);
      if (version !== MODERN) return refuse(key, -32022, 'Unsupported protocol version', { supported: VERSIONS, requested: version.slice(0, 100) });
      const name = clientName(meta[`${META}clientInfo`]);
      if (name) link.met(name);
      if (method === 'tools/call') return call(key, params, (r) => modern(r, link.version));
      const r = Object.hasOwn(ready.modern, method) ? ready.modern[method]! : null;
      return r ? answer(key, r) : refuse(key, -32601, `Method not found: ${method.slice(0, 100)}`);
    },
    close() { for (const s of now.values()) s.abort(); },
  };
}
