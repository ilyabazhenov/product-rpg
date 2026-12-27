import { spawn } from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Каждая строка stdout и stderr по мере появления. */
  onLine?: (line: string, stream: 'out' | 'err') => void;
  /** Сколько последних знаков вывода хранить (по умолчанию 8 МБ); 0 — только `onLine`. */
  keep?: number;
  /** Закрытие приложения её не прерывает: только для коротких программ, которые нельзя бросить на полпути. */
  finish?: boolean;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
  /** Остановили мы: по просьбе или по времени. */
  stopped: 'signal' | 'timeout' | null;
  /** Процесс прибит снаружи или упал по сигналу. */
  crashed: boolean;
  ms: number;
}

const WINDOWS = process.platform === 'win32';
const live = new Set<(sig: NodeJS.Signals) => void>();

/** Приложение закрывают: всё запущенное уходит вместе с дочерними процессами, кроме запущенного с `finish`. */
export function killAll(): number {
  const n = live.size;
  for (const kill of live) kill('SIGKILL');
  live.clear();
  return n;
}
export const liveCount = (): number => live.size;

/**
 * Запуск программы своей группой процессов: остановка и предел времени убирают и всё, что она запустила.
 * Бросает, только если программа не запустилась совсем.
 */
export function run(file: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const keep = opts.keep ?? 8_000_000;
    if (opts.signal?.aborted) {
      resolve({ stdout: '', stderr: '', code: -1, stopped: 'signal', crashed: false, ms: 0 });
      return;
    }
    const child = spawn(file, [...args], { cwd: opts.cwd, env: opts.env, detached: !WINDOWS, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let stopped: RunResult['stopped'] = null;
    let settled = false;
    const pending = { out: '', err: '' };
    const running = (): boolean => child.exitCode === null && child.signalCode === null;

    const killGroup = (sig: NodeJS.Signals): void => {
      if (child.pid === undefined) return;
      if (WINDOWS) {
        if (running()) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
        return;
      }
      try { process.kill(-child.pid, sig); } catch { /* группы уже нет */ }
    };
    const stop = (why: 'signal' | 'timeout'): void => {
      if (stopped || settled) return;
      stopped = why;
      killGroup('SIGTERM');
      setTimeout(() => killGroup('SIGKILL'), 2_000).unref();
    };
    if (!opts.finish) live.add(killGroup);
    const timer = opts.timeoutMs ? setTimeout(() => stop('timeout'), opts.timeoutMs) : undefined;
    const onAbort = (): void => stop('signal');
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      // Внуки, оставшиеся после выхода главного процесса, тоже уходят.
      killGroup('SIGKILL');
      live.delete(killGroup);
      fn();
    };
    const take = (stream: 'out' | 'err') => (chunk: string): void => {
      if (keep > 0) {
        // Обрезаем с запасом: иначе большой вывод копировался бы на каждом куске.
        if (stream === 'out') { stdout += chunk; if (stdout.length > keep * 2) stdout = stdout.slice(-keep); }
        else { stderr += chunk; if (stderr.length > keep * 2) stderr = stderr.slice(-keep); }
      }
      if (!opts.onLine) return;
      pending[stream] += chunk;
      let nl: number;
      while ((nl = pending[stream].search(/[\r\n]/)) >= 0) {
        const line = pending[stream].slice(0, nl);
        pending[stream] = pending[stream].slice(nl + 1);
        if (line !== '') opts.onLine(line, stream);
      }
    };
    child.stdout.setEncoding('utf8').on('data', take('out'));
    child.stderr.setEncoding('utf8').on('data', take('err'));
    child.stdin.on('error', () => undefined);
    child.on('error', (e) => finish(() => reject(e)));
    const done = (code: number | null, sig: NodeJS.Signals | null): void => finish(() => {
      for (const s of ['out', 'err'] as const) if (pending[s] !== '') opts.onLine?.(pending[s], s);
      resolve({ stdout, stderr, code: code ?? -1, stopped, crashed: sig !== null && !stopped, ms: Date.now() - started });
    });
    // Внук может держать вывод открытым: ждём его недолго.
    child.on('exit', (code, sig) => setTimeout(() => done(code, sig), 1_500).unref());
    child.on('close', done);
    child.stdin.end(opts.stdin ?? '');
  });
}

/** Отказ запуска — тоже результат: вызывающему не нужен свой try. */
export async function tryRun(file: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  try { return await run(file, args, opts); } catch (e) {
    return { stdout: '', stderr: e instanceof Error ? e.message : String(e), code: -1, stopped: null, crashed: false, ms: 0 };
  }
}
