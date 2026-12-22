/** Процесс сценариев: оценки и тесты идут здесь, окно не зависает, а сбой не закрывает приложение. */
import { createEngine, type AsyncApi, type Engine } from '../app/engine.ts';
import type { Keys } from '../app/api.ts';
import { killAll } from '../platform/process.ts';
import { createPrograms } from '../platform/programs.ts';

interface Port { postMessage(m: unknown): void; on(e: 'message', f: (m: { data: unknown }) => void): void }
const port = (process as unknown as { parentPort: Port }).parentPort;
// Electron выдаёт архивы `.asar` за папки. Здесь читают чужие сборки, и нужен сам файл; свой код уже загружен.
(process as { noAsar?: boolean }).noAsar = true;

const [dataDir, fakeBin, version] = process.argv.slice(2);

/** Ключи хранит главный процесс: шифрование есть только у него. */
let asked = 0;
const waiting = new Map<number, { ok: (v: string | null) => void; no: (e: Error) => void }>();
const key = (op: 'get' | 'set' | 'remove', name: string, value?: string): Promise<string | null> => new Promise((ok, no) => {
  asked += 1;
  waiting.set(asked, { ok, no });
  port.postMessage({ type: 'key', id: asked, op, name, value });
});
const keys: Keys = { get: (id) => key('get', id), set: async (id, v) => { await key('set', id, v); }, remove: async (id) => { await key('remove', id); } };

const starting: Promise<Engine> = createEngine({ dataDir: dataDir!, programs: createPrograms(fakeBin || undefined), keys, ...(version ? { version } : {}), onState: (state) => port.postMessage({ type: 'state', state }) });
starting.catch((e: unknown) => port.postMessage({ type: 'fatal', message: e instanceof Error ? e.message : String(e) }));

port.on('message', (m) => {
  const v = m.data as { type: 'call'; id: number; method: keyof AsyncApi; args: unknown[] } | { type: 'close' } | { type: 'key'; id: number; ok: boolean; value: string | null };
  if (v.type === 'key') {
    const w = waiting.get(v.id);
    waiting.delete(v.id);
    if (v.ok) w?.ok(v.value); else w?.no(new Error(v.value ?? 'Ключ не сохранился'));
    return;
  }
  void (async () => {
    if (v.type === 'close') { await (await starting.catch(() => null))?.close(); port.postMessage({ type: 'closed' }); return; }
    try {
      const engine = await starting;
      const fn = engine.api[v.method] as (...a: unknown[]) => Promise<unknown>;
      port.postMessage({ type: 'reply', id: v.id, ok: true, value: await fn(...v.args) });
    } catch (e) { port.postMessage({ type: 'reply', id: v.id, ok: false, value: e instanceof Error ? e.message : String(e) }); }
  })().catch((e: unknown) => console.error(e));
});
process.on('exit', () => { killAll(); });
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
