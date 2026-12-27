import { mkdtemp, readdir, realpath, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tryRun, type RunResult } from './process.ts';

const TOOL = '/usr/bin/hdiutil';
const PREFIX = 'prpg-image-';

/**
 * hdiutil не прерываем и при закрытии приложения: убитый посреди открытия, он оставляет образ занятым,
 * и его не открыть никому до перезагрузки. Доделает сам за доли секунды, а открытое закроет `closeLeft`.
 */
const hdiutil = (args: string[], timeoutMs: number): Promise<RunResult> => tryRun(TOOL, args, { timeoutMs, finish: true });

async function close(dir: string): Promise<void> {
  if ((await hdiutil(['detach', dir], 30_000)).code !== 0) await hdiutil(['detach', '-force', dir], 30_000);
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };

/** Прошлая копия ушла, а её hdiutil ещё открывает образ в этой папке. Убрать папку сейчас — образ останется открытым насовсем: закрывать будет не по чему. */
async function busy(name: string): Promise<boolean> {
  for (let i = 0; i < 100; i += 1) {
    if ((await tryRun('/usr/bin/pgrep', ['-f', `hdiutil attach .*/${name} `], { timeoutMs: 5_000 })).code === 1) return false;
    await new Promise((go) => setTimeout(go, 100));
  }
  return true;
}

/** Приложение закрыли, пока образ был открыт: закрыть оставшееся. Образы работающих копий не трогаем. */
export async function closeLeft(): Promise<void> {
  if (process.platform !== 'darwin') return;
  for (const name of await readdir(tmpdir()).catch(() => [])) {
    const pid = new RegExp(`^${PREFIX}(\\d+)-`).exec(name)?.[1];
    if (!pid || alive(Number(pid))) continue;
    const dir = await realpath(join(tmpdir(), name)).catch(() => null);
    // Не дождались — уберёт следующий запуск.
    if (!dir || await busy(name)) continue;
    await close(dir);
    await rmdir(dir).catch(() => undefined);
  }
}

/**
 * Открыть образ DMG только на чтение, без окна Finder, посмотреть внутрь и закрыть.
 * null — не открылся: зашифрован, испорчен или уже открыт. Открытый пользователем образ не трогаем и не закрываем.
 */
export async function lookInside<T>(image: string, look: (dir: string) => Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (process.platform !== 'darwin' || signal?.aborted) return null;
  // Зашифрованный образ спросил бы пароль в окне.
  const locked = await hdiutil(['isencrypted', image], 20_000);
  if (signal?.aborted || !/encrypted:\s*NO/i.test(locked.stdout + locked.stderr)) return null;
  let open = false;
  const dir = await realpath(await mkdtemp(join(tmpdir(), `${PREFIX}${process.pid}-`)));
  try {
    // Без signal: прерванное открытие могло бы оставить образ висеть.
    const r = await hdiutil(['attach', '-readonly', '-nobrowse', '-noautoopen', '-noverify', '-mountpoint', dir, image], 60_000);
    // Прерванное открытие могло и закончиться: образ открывает не сам hdiutil, а служба.
    open = r.code === 0 || r.stopped !== null || r.crashed;
    if (r.code !== 0 || !r.stdout.includes(dir) || signal?.aborted) return null;
    return await look(dir);
  } finally {
    if (open) await close(dir);
    // Только пустую папку: если образ не закрылся, внутри чужие файлы.
    await rmdir(dir).catch(() => undefined);
  }
}
