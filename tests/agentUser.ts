import type { ChildProcessWithoutNullStreams } from 'node:child_process';

export interface Reply { id?: unknown; result?: Record<string, unknown> & { content?: { text: string }[]; isError?: boolean }; error?: { code: number; message: string } }
export interface AgentUser {
  child: ChildProcessWithoutNullStreams;
  send(m: object): void;
  ask(method: string, params?: object): Promise<Reply>;
  tool(name: string, args?: object): Promise<{ text: string; bad: boolean }>;
}
/** Агент со стороны `productrpg-mcp`: пишет в неё строки и ждёт ответ со своим номером. */
export function agentUser(child: ChildProcessWithoutNullStreams): AgentUser {
  const wait = new Map<unknown, (r: Reply) => void>();
  let rest = '';
  let n = 0;
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop()!;
    for (const l of lines) { const r = JSON.parse(l) as Reply; wait.get(r.id)?.(r); wait.delete(r.id); }
  });
  child.stdin.on('error', () => undefined);
  const send = (m: object): void => { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`); };
  const ask = (method: string, params?: object): Promise<Reply> => new Promise((ok, no) => {
    n += 1;
    const id = n;
    const late = setTimeout(() => no(new Error(`Нет ответа на ${method}`)), 15_000);
    wait.set(id, (r) => { clearTimeout(late); ok(r); });
    send({ id, method, ...(params ? { params } : {}) });
  });
  return { child, send, ask, async tool(name, args) { const r = await ask('tools/call', { name, arguments: args ?? {} }); return { text: r.result?.content?.[0]?.text ?? JSON.stringify(r), bad: r.result?.isError !== false }; } };
}
