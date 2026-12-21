import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Вместо модели: просит запретное, запоминает, что ей дали, и отвечает по форме. Сети и входа не нужно. */
export interface FakeModel { url: string; seen: string[]; close(): Promise<void> }

const body = async (req: IncomingMessage): Promise<string> => {
  const parts: Buffer[] = [];
  for await (const c of req) parts.push(c as Buffer);
  return Buffer.concat(parts).toString('utf8');
};
const listen = (s: Server): Promise<string> => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const sse = (res: ServerResponse, events: object[]): void => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const e of events) res.write(`event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
};

export interface ToolCall { name: string; input: Record<string, unknown> }

export async function fakeAnthropic(calls: ToolCall[], final: unknown): Promise<FakeModel> {
  const seen: string[] = [];
  let asked = false;
  const server = createServer((req, res) => void (async () => {
    const text = await body(req);
    if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"input_tokens":1}'); return; }
    const json = JSON.parse(text) as { tools?: { name: string }[]; model: string; stream?: boolean };
    const tools = json.tools?.map((t) => t.name) ?? [];
    // Служебные запросы программы (заголовок, проверка) идут без нашей формы ответа.
    const main = tools.includes('StructuredOutput');
    if (main) seen.push(text);
    const use = !main ? [] : asked ? [{ name: 'StructuredOutput', input: final as Record<string, unknown> }] : calls;
    if (main) asked = true;
    const blocks = use.length === 0
      ? [{ start: { type: 'text', text: '' }, delta: { type: 'text_delta', text: 'ok' } }]
      : use.map((c, i) => ({ start: { type: 'tool_use', id: `toolu_${seen.length}_${i}`, name: c.name, input: {} }, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } }));
    const msg = { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: 'fake-model-1', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
    const stop = use.length === 0 ? 'end_turn' : 'tool_use';
    if (json.stream === false) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ...msg, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' })); return; }
    sse(res, [
      { type: 'message_start', message: msg },
      ...blocks.flatMap((b, index) => [{ type: 'content_block_start', index, content_block: b.start }, { type: 'content_block_delta', index, delta: b.delta }, { type: 'content_block_stop', index }]),
      { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } },
      { type: 'message_stop' },
    ]);
  })());
  return { url: await listen(server), seen, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}

export async function fakeOpenAI(commands: string[], final: unknown): Promise<FakeModel> {
  const seen: string[] = [];
  let step = 0;
  const server = createServer((req, res) => void (async () => {
    const text = await body(req);
    if (!req.url?.includes('/responses')) { res.writeHead(404); res.end(); return; }
    seen.push(text);
    const cmd = commands[step];
    step += 1;
    const item = cmd === undefined
      ? { type: 'message', role: 'assistant', id: `m${step}`, content: [{ type: 'output_text', text: JSON.stringify(final) }] }
      : { type: 'custom_tool_call', id: `f${step}`, call_id: `c${step}`, namespace: 'functions', name: 'exec', input: `text(JSON.stringify(await tools.exec_command(${JSON.stringify({ cmd })})))` };
    const id = `resp_${step}`;
    sse(res, [
      { type: 'response.created', response: { id } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id, usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 } } },
    ]);
  })());
  return { url: await listen(server), seen, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
