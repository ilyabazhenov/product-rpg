import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createSecure } from 'node:https';
import type { AddressInfo } from 'node:net';

export interface Seen { path: string; auth: string | undefined; body: { model: string; messages: Record<string, unknown>[]; tools?: { function: { name: string } }[]; [k: string]: unknown } | null }
export interface Call { name: string; args: unknown }
export type Say = { calls?: Call[]; text?: string; status?: number; error?: unknown; headers?: Record<string, string>; json?: boolean; cut?: boolean; hang?: boolean; finish?: string };
export interface FakeApi { url: string; seen: Seen[]; chats(): Seen[]; close(): Promise<void> }

const read = async (req: IncomingMessage): Promise<string> => { const p: Buffer[] = []; for await (const c of req) p.push(c as Buffer); return Buffer.concat(p).toString('utf8'); };

/**
 * Сервис с протоколом OpenAI и привычками DeepSeek: мысли отдельным полем, которое надо вернуть, ответ мелкими кусками, строки `: keep-alive`.
 * `say` решает, что ответит модель на очередной запрос; номер — с единицы.
 */
export async function fakeApi(say: (n: number, s: Seen) => Say | Promise<Say>, o: { key?: string; models?: unknown; prefix?: string; /** Сертификат: с ним сервис отвечает по https. */ tls?: { key: string; cert: string }; /** Что сервис добавляет к расходу. */ usage?: object } = {}): Promise<FakeApi> {
  const seen: Seen[] = [];
  const prefix = o.prefix ?? '';
  let n = 0;
  const json = (res: ServerResponse, status: number, v: unknown, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(v)); };
  const answer = (req: IncomingMessage, res: ServerResponse): void => void (async () => {
    const raw = await read(req);
    const s: Seen = { path: req.url ?? '', auth: req.headers.authorization, body: raw ? JSON.parse(raw) as Seen['body'] : null };
    seen.push(s);
    if (o.key && s.auth !== `Bearer ${o.key}`) { json(res, 401, { error: { message: `Incorrect API key provided: ${s.auth?.slice(7)}` } }); return; }
    if (s.path === `${prefix}/models`) { if (o.models === undefined) json(res, 404, {}); else json(res, 200, { object: 'list', data: o.models }); return; }
    if (s.path !== `${prefix}/chat/completions`) { json(res, 404, {}); return; }
    n += 1;
    const a = await say(n, s);
    if (a.hang) return;
    if (a.status) { json(res, a.status, { error: a.error }, a.headers); return; }
    // Мысли прошлых ходов обязаны вернуться, иначе DeepSeek отвечает 400.
    if (s.body!.messages.some((m) => m.role === 'assistant' && !m.reasoning_content)) { json(res, 400, { error: { message: 'The reasoning_content in the thinking mode must be passed back to the API.' } }); return; }
    const calls = (a.calls ?? []).map((c, i) => ({ id: `call-${n}-${i}`, name: c.name, args: typeof c.args === 'string' ? c.args : JSON.stringify(c.args) }));
    const usage = { prompt_tokens: 100, completion_tokens: 10, ...o.usage };
    const finish = a.finish ?? (calls.length ? 'tool_calls' : 'stop');
    if (a.json) { json(res, 200, { model: 'fake-1.5', usage, choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content: a.text ?? null, reasoning_content: 'думаю', tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) } }] }); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const push = (delta: object, more: object = {}): void => { res.write(`data: ${JSON.stringify({ model: 'fake-1.5', choices: [{ index: 0, delta, finish_reason: null, ...more }] })}\r\n\r\n`); };
    res.write(': keep-alive\n\n');
    push({ role: 'assistant', content: null, reasoning_content: 'ду' });
    push({ reasoning_content: 'маю' });
    for (let i = 0; i < (a.text?.length ?? 0); i += 7) push({ content: a.text!.slice(i, i + 7) });
    calls.forEach((c, index) => {
      push({ tool_calls: [{ index, id: c.id, type: 'function', function: { name: c.name, arguments: '' } }] });
      for (let i = 0; i < c.args.length; i += 11) push({ tool_calls: [{ index, function: { arguments: c.args.slice(i, i + 11) } }] });
    });
    if (a.cut) { res.destroy(); return; }
    push({}, { finish_reason: finish });
    res.write(`data: ${JSON.stringify({ model: 'fake-1.5', choices: [], usage })}\n\ndata: [DONE]\n\n`);
    res.end();
  })();
  const server = o.tls ? createSecure(o.tls, answer) : createServer(answer);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `${o.tls ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}${prefix}`, seen, chats: () => seen.filter((s) => s.path.endsWith('/chat/completions')),
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}

/** Ответы инструментов из последнего запроса. */
export const results = (s: Seen): string[] => s.body!.messages.filter((m) => m.role === 'tool').map((m) => String(m.content));

/** Пройти пробу подключения: прочитать файл и вернуть слово. */
export function probe(s: Seen): Say {
  const got = results(s).at(-1);
  return got ? { calls: [{ name: 'answer', args: { word: /проверки: (\w+)/.exec(got)?.[1] ?? '' } }] } : { calls: [{ name: 'read_file', args: { path: 'note.txt' } }] };
}
