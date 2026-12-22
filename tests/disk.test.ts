import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type * as Fs from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createEngine } from '../src/app/engine.ts';
import type { AppState } from '../src/contract/state.ts';
import { writeSafely } from '../src/platform/files.ts';
import { createPrograms } from '../src/platform/programs.ts';
import type { Runner } from '../src/runners/types.ts';
import { put, tmp } from './helpers.ts';

/** Диск, каким его в тесте не сделать: переполненный и медленный. */
const disk = vi.hoisted(() => ({ full: false, slow: 0, stuck: false, swap: null as ((from: string, to: string) => void) | null }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof Fs>();
  return {
    ...fs,
    open: async (...a: Parameters<typeof fs.open>) => {
      const h = await fs.open(...a);
      if (disk.full) h.sync = async () => { throw Object.assign(new Error('ENOSPC: no space left on device, fsync'), { code: 'ENOSPC' }); };
      return h;
    },
    rename: async (...a: Parameters<typeof fs.rename>) => { disk.swap?.(String(a[0]), String(a[1])); return fs.rename(...a); },
    rm: async (...a: Parameters<typeof fs.rm>) => { if (disk.stuck && String(a[0]).includes('src-1')) throw Object.assign(new Error('EACCES: permission denied, rm'), { code: 'EACCES' }); if (String(a[0]).endsWith('snapshots')) await new Promise((r) => setTimeout(r, disk.slow)); return fs.rm(...a); },
  };
});
afterEach(() => { disk.full = false; disk.slow = 0; disk.stuck = false; disk.swap = null; });

const off: Runner = { id: 'claude', status: async () => ({ id: 'claude', state: 'missing', version: null, pays: null, note: null, until: null, models: [], freeModel: true }), ask: async () => { throw new Error('нет'); } };
const start = (dataDir: string, onState: (s: AppState) => void = () => undefined): ReturnType<typeof createEngine> => createEngine({ dataDir, programs: createPrograms(), onState, runners: { claude: off, codex: { ...off, id: 'codex' } } });
const seeded = (): string => { const d = tmp(); put(d, { 'settings.json': JSON.stringify({ version: 1, welcomed: true, net: false, last: null }), 'heroes/hero-one.json': JSON.stringify({ version: 1, id: 'hero-one', name: 'Первый', type: 'app', beast: 'owl', hue: 'violet', sources: [], createdAt: '2026-12-01T10:00:00.000Z', answers: { И8: { id: 'И8', verdict: 'yes', why: 'Прежнее', evidence: [], judge: { by: 'program' }, at: '2026-12-01T10:00:00.000Z', checkVersion: 0 } } }) }); return d; };

it('на полном диске не остаётся недописанных файлов, прежний цел', async () => {
  const d = tmp();
  await writeSafely(join(d, 'a.json'), 'прежний');
  disk.full = true;
  for (let i = 0; i < 3; i += 1) await expect(writeSafely(join(d, 'a.json'), 'новый')).rejects.toThrow('ENOSPC');
  expect(readdirSync(d)).toEqual(['a.json']);
  expect(readFileSync(join(d, 'a.json'), 'utf8')).toBe('прежний');
});

it('файл меняется одной заменой: до неё на месте прежний, а новый рядом уже целый', async () => {
  const file = join(tmp(), 'a.json');
  await writeSafely(file, 'прежний');
  const seen: string[][] = [];
  disk.swap = (from, to) => { seen.push([to, readFileSync(to, 'utf8'), readFileSync(from, 'utf8')]); };
  await writeSafely(file, 'новый');
  expect(seen).toEqual([[file, 'прежний', 'новый']]);
  expect(readFileSync(file, 'utf8')).toBe('новый');
});

it('проверки сменились, а прежние снимки убираются долго: сценарии поднимаются', async () => {
  disk.slow = 300;
  const seen: AppState[] = [];
  const e = await start(seeded(), (s) => seen.push(s));
  await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
  expect(seen[0]!.heroes[0]!.answers['И8']!.verdict).toBe('unknown');
  await e.close();
});

it('удалили и вернули героя, который ещё не записался: возвращается последнее', async () => {
  const d = seeded();
  const e = await start(d);
  disk.full = true;
  await e.api.updateHero('hero-one', { name: 'Последнее имя' });
  expect((await e.api.state()).unsaved).toContain('нет места');
  await expect(e.api.removeHero('hero-one')).rejects.toThrow('Герой не удалён. На диске нет места');
  // Удалить не вышло: герой в отряде и по-прежнему ждёт записи.
  expect((await e.api.state()).unsaved).toContain('нет места');
  disk.full = false;
  await e.api.removeHero('hero-one');
  expect(existsSync(join(d, 'heroes/hero-one.json'))).toBe(false);
  await e.api.restoreHero('hero-one');
  expect((await e.api.state()).heroes[0]!.name).toBe('Последнее имя');
  expect(await e.close()).toBeNull();
});

it('копия удалённого героя не убралась — последнее всё равно пишется и о нём говорят', async () => {
  const d = seeded();
  put(d, { 'heroes/hero-two.json': JSON.stringify({ ...JSON.parse(readFileSync(join(d, 'heroes/hero-one.json'), 'utf8')) as object, id: 'hero-two', sources: [{ kind: 'folder', id: 'src-1', path: d }] }) });
  const e = await start(d);
  disk.stuck = true;
  await expect(e.api.removeHero('hero-two')).rejects.toThrow('EACCES');
  disk.full = true;
  await e.api.updateHero('hero-one', { name: 'Последнее имя' });
  expect(await e.close()).toContain('нет места');
  disk.full = false;
  expect(await e.close()).toBeNull();
});

it('удалённый герой другого типа лежит в том же формате, что и в отряде: прежняя программа его не тронет', async () => {
  const d = seeded();
  const file = join(d, 'heroes/hero-one.json');
  put(d, { 'heroes/hero-one.json': JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')) as object, type: 'web' }) });
  const e = await start(d);
  await e.api.updateHero('hero-one', { name: 'Сайт' });
  const format = (path: string): number => (JSON.parse(readFileSync(path, 'utf8')) as { version: number }).version;
  expect(format(file)).toBe(2);
  await e.api.removeHero('hero-one');
  expect(format(join(d, 'removed/hero-one.json'))).toBe(2);
});

it('закрытие говорит, что не записалось, и повторяется', async () => {
  const d = seeded();
  const e = await start(d);
  disk.full = true;
  await e.api.updateHero('hero-one', { name: 'Последнее имя' });
  expect(await e.close()).toContain('нет места');
  disk.full = false;
  expect(await e.close()).toBeNull();
  expect(readFileSync(join(d, 'heroes/hero-one.json'), 'utf8')).toContain('Последнее имя');
});
