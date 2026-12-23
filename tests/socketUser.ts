import { connect, type Socket } from 'node:net';

export interface Reply { id?: unknown; result?: { content?: { text: string }[]; isError?: boolean; serverInfo?: object }; error?: { code: number } }
export interface User { tool(name: string, args?: object): Promise<{ text: string; bad: boolean }>; send(m: object | string): void; next(): Promise<Reply>; gone: Promise<void>; socket: Socket }
/** Кого закрыть после теста. */
const users: Socket[] = [];
export const dropUsers = (): void => { for (const u of users.splice(0)) u.destroy(); };
/** Как `productrpg-mcp`: первой строкой — папка и имя. */
export async function socketUser(sock: string, cwd: string | null, client: object = { name: 'claude-code' }): Promise<User> {
  const socket = connect(sock);
  users.push(socket);
  await new Promise<void>((ok, bad) => { socket.once('connect', ok); socket.once('error', bad); });
  socket.on('error', () => undefined);
  const got: Reply[] = [];
  const want: ((r: Reply) => void)[] = [];
  let rest = '';
  socket.setEncoding('utf8').on('data', (d: string) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop()!;
    for (const l of lines) { const r = JSON.parse(l) as Reply; const w = want.shift(); if (w) w(r); else got.push(r); }
  });
  const send = (m: object | string): void => { socket.write(`${typeof m === 'string' ? m : JSON.stringify({ jsonrpc: '2.0', ...m })}\n`); };
  if (cwd !== null) send({ method: 'notifications/productrpg/hello', params: { exchange: 1, cwd, client } });
  const next = (): Promise<Reply> => new Promise((ok) => { const r = got.shift(); if (r) ok(r); else want.push(ok); });
  let id = 0;
  return {
    socket, send, next, gone: new Promise((ok) => { socket.once('close', () => ok()); }),
    async tool(name, args) { id += 1; send({ id, method: 'tools/call', params: { name, ...(args ? { arguments: args } : {}) } }); const r = await next(); return { text: r.result?.content?.[0]?.text ?? JSON.stringify(r), bad: r.result?.isError !== false }; },
  };
}
