import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readdir, rename, unlink } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { words } from './words/index.ts';

/** Длиннее macOS путь сокета не примет: `sun_path` — 104 байта вместе с нулём на конце. */
const PATH_MAX = 103;

export interface Line { send(text: string): void; /** Дослать и закрыть. */ end(): void }
export interface Lines {
  /** Новое подключение. null — не принимаем. */
  open(line: Line): { take(text: string): void; close(): void } | null;
  /** Наибольшая длина строки в байтах: дальше подключение рвём. */
  max: number;
  /** Сокет перестал работать сам. */
  failed(e: Error): void;
}

/**
 * Локальный сокет, который принимает строки. Папка `0700` и сокет `0600`: другим пользователям Mac он закрыт.
 * Открываем под временным именем и переименовываем: Node при закрытии удаляет файл по тому имени, с которым открывал,
 * и прежний процесс сценариев, закрываясь, не заденет сокет нового.
 */
export async function serveLines(path: string, o: Lines): Promise<{ close(): Promise<void> }> {
  const dir = dirname(path);
  const own = join(dir, `n-${randomBytes(2).toString('hex')}`);
  if (Buffer.byteLength(path) > PATH_MAX || Buffer.byteLength(own) > PATH_MAX) throw new Error(words().socket.long);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  // Остались от запуска, который оборвали между открытием и переименованием.
  for (const f of await readdir(dir)) if (/^n-[0-9a-f]{4}$/.test(f)) await unlink(join(dir, f)).catch(() => undefined);

  const open = new Set<Socket>();
  const server: Server = createServer((s) => {
    const line: Line = { send: (t) => { if (s.writable) s.write(`${t}\n`); }, end: () => { s.end(); } };
    const user = o.open(line);
    s.on('error', () => undefined);
    if (!user) { s.destroy(); return; }
    open.add(s);
    let parts: Buffer[] = [];
    let size = 0;
    s.on('data', (b: Buffer) => {
      let from = 0;
      for (let i = b.indexOf(10); i >= 0; i = b.indexOf(10, from)) {
        const text = Buffer.concat([...parts, b.subarray(from, i)]).toString('utf8');
        from = i + 1;
        const long = size + from > o.max;
        parts = [];
        size = 0;
        if (long) { s.destroy(); return; }
        if (text.trim()) user.take(text);
      }
      if (from < b.length) { parts.push(b.subarray(from)); size += b.length - from; }
      if (size > o.max) s.destroy();
    });
    s.on('close', () => { open.delete(s); user.close(); });
  });
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(own, () => { server.off('error', no); ok(); }); });
  server.on('error', (e) => o.failed(e));
  const drop = async (): Promise<void> => { for (const s of open) s.destroy(); await new Promise<void>((ok) => { server.close(() => ok()); }); };
  let ino = 0n;
  const inode = (p: string): Promise<bigint> => lstat(p, { bigint: true }).then((s) => s.ino);
  try {
    await chmod(own, 0o600);
    ino = await inode(own);
    await rename(own, path);
  } catch (e) { await drop(); throw e; }
  return {
    async close() {
      await drop();
      // На этом месте может быть уже сокет нового процесса.
      if (await inode(path).catch(() => 0n) === ino) await unlink(path).catch(() => undefined);
    },
  };
}
