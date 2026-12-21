import { join } from 'node:path';
import { safeStorage } from 'electron';
import { readJson, removeDir, writeSafely } from '../platform/files.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Ключи сервисов: на диске только зашифрованные, ключ шифра лежит в Связке ключей. Без неё не сохраняем вовсе. */
export class KeyStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly path: string;

  constructor(dataDir: string) { this.path = join(dataDir, 'keys.json'); }

  private async all(): Promise<Record<string, string>> {
    const v = await readJson(this.path);
    return isObj(v) && isObj(v.keys) ? Object.fromEntries(Object.entries(v.keys).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
  }
  private inLine<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }
  private async write(keys: Record<string, string>): Promise<void> {
    await writeSafely(this.path, JSON.stringify({ version: 1, keys }));
    // Прежняя копия хранила бы удалённый ключ.
    await removeDir(`${this.path}.bak`);
  }

  get(id: string): Promise<string | null> {
    return this.inLine(async () => {
      const v = (await this.all())[id];
      if (v === undefined) return null;
      try { return (await safeStorage.decryptStringAsync(Buffer.from(v, 'base64'))).result; } catch { return null; }
    });
  }
  set(id: string, value: string): Promise<void> {
    return this.inLine(async () => {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Связка ключей Mac недоступна, поэтому сохранить ключ негде');
      let secret: string;
      try { secret = (await safeStorage.encryptStringAsync(value)).toString('base64'); } catch { throw new Error('Связка ключей Mac не открылась. Разрешите доступ и попробуйте снова'); }
      await this.write({ ...(await this.all()), [id]: secret });
    });
  }
  remove(id: string): Promise<void> {
    return this.inLine(async () => { const { [id]: gone, ...rest } = await this.all(); if (gone !== undefined) await this.write(rest); });
  }
}
