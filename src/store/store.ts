import { readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { exists, readJson, removeDir, writeSafely } from '../platform/files.ts';
import type { ApiLink, Hero, Settings } from '../contract/state.ts';
import { savedChanges } from '../core/cause.ts';
import { savedPath } from '../core/path.ts';
import { BEASTS, HUES } from '../core/types.ts';
import { savedUsage } from '../core/usage.ts';

export const FORMAT = 1;
const ID = /^[a-z0-9-]{8,40}$/;

const EMPTY: Pick<Hero, 'about' | 'summaries' | 'unreleased' | 'assessedAt' | 'assessedHeads' | 'runs' | 'changes' | 'path' | 'scenes' | 'quest' | 'trials' | 'mayTeach' | 'readers' | 'chats' | 'testCommand' | 'testConsent' | 'testInstall' | 'usage' | 'left'> = {
  about: '', summaries: {}, unreleased: false, assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], quest: null, trials: [], mayTeach: false, readers: [], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null,
};
const LISTS = ['runs', 'changes', 'scenes', 'trials', 'readers'] as const;

const DEFAULTS: Settings = { version: 1, welcomed: false, last: null, net: true, updates: true, agents: false, agentsAll: false, apis: [] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Файл из будущей версии не читаем и не перезаписываем. */
export class NewerFormat extends Error {}

function readHero(v: unknown, id: string): Hero | null {
  if (!isObj(v) || v.id !== id || !Array.isArray(v.sources) || !isObj(v.answers)) return null;
  if (typeof v.version === 'number' && v.version > FORMAT) throw new NewerFormat(`Герой ${String(v.name)} сохранён более новой версией ProductRPG`);
  if (LISTS.some((k) => v[k] !== undefined && !Array.isArray(v[k])) || typeof v.name !== 'string' || typeof v.createdAt !== 'string') return null;
  // Поля, которых не было в прежнем файле, берём пустыми.
  const h: Hero = { ...structuredClone(EMPTY), ...(v as unknown as Hero), usage: savedUsage(v.usage), changes: savedChanges(v.changes), path: savedPath(v.path) };
  // Облик, которого мы не знаем, уронил бы рисунок.
  return { ...h, beast: BEASTS.includes(h.beast) ? h.beast : BEASTS[0], hue: HUES.includes(h.hue) ? h.hue : HUES[0] };
}

/** Единственный, кто пишет данные героев. Записи одного файла идут друг за другом. */
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  /** Что не удалось прочитать: показываем, но не трогаем. */
  readonly problems: string[] = [];
  private readonly dir: string;

  constructor(dir: string) { this.dir = dir; }

  private file(id: string): string {
    if (!ID.test(id)) throw new Error('Неверный номер героя');
    return join(this.dir, 'heroes', `${id}.json`);
  }

  private inLine<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async heroes(): Promise<Hero[]> {
    const names = await readdir(join(this.dir, 'heroes')).catch(() => [] as string[]);
    const out: Hero[] = [];
    for (const n of names.filter((x) => x.endsWith('.json'))) {
      const id = n.slice(0, -5);
      if (!ID.test(id)) continue;
      try {
        // Основной файл испорчен — берём прежнюю копию.
        const hero = readHero(await readJson(this.file(id)), id) ?? readHero(await readJson(`${this.file(id)}.bak`), id);
        if (hero) out.push(hero);
        else this.problems.push(`Не прочитан файл ${this.file(id)}`);
      } catch (e) { this.problems.push(e instanceof Error ? e.message : String(e)); }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  saveHero(hero: Hero): Promise<void> {
    const text = JSON.stringify(hero, null, 1);
    return this.inLine(() => writeSafely(this.file(hero.id), text));
  }

  /** Удалённый герой уходит в `removed`: отмена возвращает его целиком. */
  removeHero(id: string): Promise<void> {
    return this.inLine(async () => {
      const to = join(this.dir, 'removed', `${id}.json`);
      const text = JSON.stringify(await readJson(this.file(id)));
      await writeSafely(to, text);
      await removeDir(this.file(id));
      await removeDir(`${this.file(id)}.bak`);
    });
  }

  restoreHero(id: string): Promise<Hero | null> {
    return this.inLine(async () => {
      const from = join(this.dir, 'removed', `${id}.json`);
      const target = this.file(id);
      if (!(await exists(from))) return null;
      await rename(from, target);
      return readHero(await readJson(target), id);
    });
  }

  async settings(): Promise<Settings> {
    const path = join(this.dir, 'settings.json');
    const v = (await readJson(path)) ?? (await readJson(`${path}.bak`));
    const s: Settings = isObj(v) ? { ...DEFAULTS, ...(v as Partial<Settings>) } : { ...DEFAULTS };
    const whole = (a: unknown): a is ApiLink => isObj(a) && typeof a.id === 'string' && /^api-[a-z0-9]{4,20}$/.test(a.id) && [a.name, a.url, a.model].every((x) => typeof x === 'string' && x !== '');
    // Доступ открываем только по точному «да»: испорченная запись его не включит.
    return { ...s, agents: s.agents === true, agentsAll: s.agents === true && s.agentsAll === true, apis: Array.isArray(s.apis) ? s.apis.filter(whole) : [] };
  }

  saveSettings(s: Settings): Promise<void> {
    return this.inLine(() => writeSafely(join(this.dir, 'settings.json'), JSON.stringify(s, null, 1)));
  }

  /** Поменять и записать одним делом: не записалось — не действует. Иначе на экране «выключено», а программа уже ходит в сеть. */
  changeSettings(s: Settings, change: Partial<Settings>): Promise<void> {
    return this.inLine(async () => {
      const before = Object.fromEntries((Object.keys(change) as (keyof Settings)[]).map((k) => [k, s[k]]));
      Object.assign(s, change);
      try { await writeSafely(join(this.dir, 'settings.json'), JSON.stringify(s, null, 1)); } catch (e) { Object.assign(s, before); throw e; }
    });
  }

  /** Дождаться записей перед выходом. */
  async flush(): Promise<void> { await this.queue; }
}
