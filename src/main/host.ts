import { join } from 'node:path';
import { utilityProcess, type UtilityProcess } from 'electron';
import type { AppState } from '../contract/state.ts';
import { KeyStore } from './keys.ts';

interface KeyRequest { id: number; op: 'get' | 'set' | 'remove'; name: string; value?: string }

/** Запуск процесса сценариев. Упал — поднимаем заново: данные героев на диске. */
export class Host {
  private child: UtilityProcess | null = null;
  private next = 1;
  private closing = false;
  private closed: (() => void) | null = null;
  private ending: Promise<void> | null = null;
  private jobs = 0;
  private starts: number[] = [];
  /** Данные не открылись: отвечать нечем, пока пользователь не попробует снова. */
  private fatal: string | null = null;
  private readonly waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly keys: KeyStore;
  private readonly args: string[];
  private readonly onState: (s: AppState) => void;

  constructor(dataDir: string, fakeBin: string, version: string, onState: (s: AppState) => void) { this.args = [dataDir, fakeBin, version]; this.keys = new KeyStore(dataDir); this.onState = onState; this.start(); }

  /** Идёт ли работа. Спрашиваем сами: о только что начатой присланное состояние ещё не знает. Погибшие сценарии ничем не заняты. */
  busy(): Promise<boolean> {
    const asked = this.call('state', []).then((s) => (s as AppState).jobs.length > 0, () => false);
    return Promise.race([asked, new Promise<boolean>((r) => { setTimeout(() => r(this.jobs > 0), 2_000).unref(); })]);
  }

  private start(): void {
    this.jobs = 0;
    this.starts = [...this.starts.filter((t) => Date.now() - t < 60_000), Date.now()];
    const child = utilityProcess.fork(join(__dirname, '../engine/index.cjs'), this.args, { serviceName: 'ProductRPG', stdio: 'inherit' });
    this.child = child;
    const key = async (q: KeyRequest): Promise<void> => {
      const r = await (q.op === 'get' ? this.keys.get(q.name) : q.op === 'set' ? this.keys.set(q.name, q.value ?? '').then(() => null) : this.keys.remove(q.name).then(() => null))
        .then((value) => ({ ok: true, value }), (e: unknown) => ({ ok: false, value: e instanceof Error ? e.message : String(e) }));
      if (this.child === child) child.postMessage({ type: 'key', id: q.id, ...r });
    };
    child.on('message', (m: { type: string; id?: number; ok?: boolean; value?: unknown; state?: AppState; message?: string }) => {
      if (m.type === 'state') {
        if (this.child !== child) return;
        this.jobs = m.state!.jobs.length;
        this.onState(m.state!);
      }
      else if (m.type === 'key') void key(m as unknown as KeyRequest);
      else if (m.type === 'closed') this.closed?.();
      else if (m.type === 'fatal') { this.fatal = m.message ?? 'Не удалось открыть данные героев'; this.fail(this.fatal); }
      else if (m.type === 'reply') {
        const w = this.waiting.get(m.id!);
        this.waiting.delete(m.id!);
        if (m.ok) w?.resolve(m.value); else w?.reject(new Error(String(m.value)));
      }
    });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      this.fail('Работа прервалась и запущена заново. Повторите действие');
      if (this.closing) { this.closed?.(); return; }
      if (this.starts.length < 5) this.start();
    });
  }

  private fail(message: string): void {
    for (const w of this.waiting.values()) w.reject(new Error(message));
    this.waiting.clear();
  }

  call(method: string, args: unknown[]): Promise<unknown> {
    const child = this.child;
    if (this.fatal) return Promise.reject(new Error(this.fatal));
    if (!child) return Promise.reject(new Error('Приложение не может продолжить работу. Перезапустите его'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      child.postMessage({ type: 'call', id, method, args });
    });
  }

  /** Поднять сценарии заново, в том числе после `close`, если программа всё-таки не закрылась. */
  restart(): void {
    this.closing = false;
    this.closed = null;
    this.ending = null;
    const old = this.child;
    this.child = null;
    this.fatal = null;
    this.starts = [];
    this.fail('Открываю данные заново');
    old?.kill();
    this.start();
  }

  /** Остановить всё запущенное и дождаться записи данных, но не дольше пяти секунд. Второй вызов ждёт первый. */
  close(): Promise<void> { return (this.ending ??= this.end()); }
  private async end(): Promise<void> {
    this.closing = true;
    // Пока ждём, сценарии могут поднять заново: новый процесс не наш.
    const child = this.child;
    if (!child) return;
    await Promise.race([new Promise<void>((r) => { this.closed = r; child.postMessage({ type: 'close' }); }), new Promise((r) => setTimeout(r, 5_000))]);
    child.kill();
  }
}
