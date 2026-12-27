import { join } from 'node:path';
import { utilityProcess, type UtilityProcess } from 'electron';
import type { AppState } from '../contract/state.ts';
import type { Lang, LangChoice } from '../lang/index.ts';
import { explain } from '../platform/trouble.ts';
import { KeyStore } from './keys.ts';
import { words } from './words/index.ts';

interface KeyRequest { id: number; op: 'get' | 'set' | 'remove'; name: string; value?: string }

/** Запуск процесса сценариев. Упал — поднимаем заново: данные героев на диске. */
export class Host {
  private child: UtilityProcess | null = null;
  private next = 1;
  private closing = false;
  private closed: ((unsaved: string | null) => void) | null = null;
  private ending: Promise<void> | null = null;
  private reopening: Promise<void> | null = null;
  private jobs = 0;
  /** Почему последнее не записано, по последнему состоянию. */
  private unsaved: string | null = null;
  private starts: number[] = [];
  /** Данные не открылись: отвечать нечем, пока пользователь не попробует снова. */
  private fatal: string | null = null;
  private readonly waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly keys: KeyStore;
  private args: string[];
  private readonly onState: (s: AppState) => void;
  private readonly note: (text: string) => void;

  constructor(dataDir: string, fakeBin: string, version: string, lang: Lang, onState: (s: AppState) => void, note: (text: string) => void) { this.note = note; this.args = [dataDir, fakeBin, version, lang]; this.keys = new KeyStore(dataDir); this.onState = onState; this.start(); }

  /** Идёт ли работа. Спрашиваем сами: о только что начатой присланное состояние ещё не знает. Погибшие сценарии ничем не заняты. */
  busy(): Promise<boolean> {
    const asked = this.call('state', []).then((s) => (s as AppState).jobs.length > 0, () => false);
    return Promise.race([asked, new Promise<boolean>((r) => { setTimeout(() => r(this.jobs > 0), 2_000).unref(); })]);
  }

  private start(): void {
    this.jobs = 0;
    this.unsaved = null;
    this.starts = [...this.starts.filter((t) => Date.now() - t < 60_000), Date.now()];
    const child = utilityProcess.fork(join(__dirname, '../engine/index.cjs'), this.args, { serviceName: 'ProductRPG', stdio: ['ignore', 'inherit', 'pipe'] });
    this.child = child;
    child.stderr?.on('data', (b: Buffer) => { process.stderr.write(b); this.note(b.toString('utf8')); });
    const key = async (q: KeyRequest): Promise<void> => {
      const r = await (q.op === 'get' ? this.keys.get(q.name) : q.op === 'set' ? this.keys.set(q.name, q.value ?? '').then(() => null) : this.keys.remove(q.name).then(() => null))
        .then((value) => ({ ok: true, value }), (e: unknown) => ({ ok: false, value: explain(e) }));
      if (this.child === child) child.postMessage({ type: 'key', id: q.id, ...r });
    };
    child.on('message', (m: { type: string; id?: number; ok?: boolean; value?: unknown; state?: AppState; message?: string; unsaved?: string | null }) => {
      if (m.type === 'state') {
        if (this.child !== child) return;
        this.jobs = m.state!.jobs.length;
        this.unsaved = m.state!.unsaved;
        // Старый процесс закрывают ради нового: по его состоянию окно открылось бы раньше времени.
        if (!this.reopening) this.onState(m.state!);
      }
      else if (m.type === 'key') void key(m as unknown as KeyRequest);
      else if (m.type === 'closed') this.closed?.(m.unsaved ?? null);
      else if (m.type === 'fatal') { if (this.child !== child) return; this.fatal = m.message ?? words().host.fatal; this.fail(this.fatal); }
      else if (m.type === 'reply') {
        const w = this.waiting.get(m.id!);
        this.waiting.delete(m.id!);
        if (m.ok) w?.resolve(m.value); else w?.reject(new Error(String(m.value)));
      }
    });
    child.on('exit', (code) => {
      if (this.child !== child) return;
      if (!this.closing) this.note(`процесс закрылся сам, код ${code}`);
      this.child = null;
      this.fail(words().host.broke);
      if (this.closing) { this.closed?.(null); return; }
      if (this.starts.length < 5) this.start();
    });
  }

  private fail(message: string): void {
    for (const w of this.waiting.values()) w.reject(new Error(message));
    this.waiting.clear();
  }

  call(method: string, args: unknown[]): Promise<unknown> { return this.ask({ type: 'call', method, args }); }
  /** Записать выбор языка. `over` — закончить после этого: проверку и конец сценарии делают одним действием. */
  language(choice: LangChoice, over: boolean): Promise<{ over: boolean; why: string | null }> { return this.ask({ type: 'language', choice, over }) as Promise<{ over: boolean; why: string | null }>; }
  /** На каком языке поднять сценарии в следующий раз. */
  speak(lang: Lang): void { this.args = [...this.args.slice(0, 3), lang]; }

  private ask(m: object): Promise<unknown> {
    const child = this.child;
    if (this.fatal) return Promise.reject(new Error(this.fatal));
    if (!child) return Promise.reject(new Error(words().host.dead));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      child.postMessage({ ...m, id });
    });
  }

  /** Открыть заново по просьбе человека. Идёт работа или последнее не записано — сначала останавливаем и записываем, как при выходе: начатую оценку потом можно продолжить. */
  reopen(again: (why: string) => Promise<boolean>): Promise<void> {
    // Второе нажатие ждёт первое: иначе подняли бы два процесса на одних данных.
    return (this.reopening ??= (async () => {
      if (this.jobs > 0 || this.unsaved !== null) await this.close(again);
      this.restart();
    })().finally(() => { this.reopening = null; }));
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
    this.fail(words().host.reopen);
    // Ещё не запустился — `kill` его не возьмёт, и он остался бы вторым.
    if (old && !old.kill()) old.once('spawn', () => { old.kill(); });
    this.start();
  }

  /** Остановить всё запущенное и дождаться записи данных, но не дольше пяти секунд. Последнее не записалось — решает `again`: пробовать ещё или закрыть так. Второй вызов ждёт первый. */
  close(again: (why: string) => Promise<boolean>): Promise<void> { return (this.ending ??= this.end(again)); }
  private async end(again: (why: string) => Promise<boolean>): Promise<void> {
    this.closing = true;
    // Пока ждём, сценарии могут поднять заново: новый процесс не наш.
    const child = this.child;
    if (!child) return;
    let why = this.unsaved;
    const ask = async (): Promise<void> => {
      // Не ответили в срок — молчание не значит «записано»: остаётся то, что знали.
      const said = await Promise.race([new Promise<string | null>((r) => { this.closed = r; child.postMessage({ type: 'close' }); }), new Promise<undefined>((r) => { setTimeout(r, 5_000); })]);
      if (said !== undefined) why = said;
    };
    await ask();
    while (why !== null && this.child === child && await again(why)) await ask();
    child.kill();
  }
}
