import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { Store } from '../src/store/store.ts';
import { put, tmp } from './helpers.ts';

const SIZE = 3_000_000;
/** Пишет героя без остановки и говорит номер каждой записи, которая уже легла на диск. */
const WRITER = `
const { Store } = await import(process.argv[1]);
const store = new Store(process.argv[2]);
const [h] = await store.heroes();
for (let n = Number(h.about) + 1; ; n += 1) { h.about = String(n); h.summaries = { ui: 'x'.repeat(${SIZE} + n) }; await store.saveHero(h); process.stdout.write(n + '\\n'); }
`;

it('процесс убивают посреди записи: герой читается, записанное не теряется', async () => {
  const dir = tmp();
  const heroes = join(dir, 'heroes');
  put(dir, { 'heroes/hero-one.json': JSON.stringify({ version: 1, id: 'hero-one', name: 'Первый', about: '0', type: 'app', beast: 'owl', hue: 'violet', sources: [], createdAt: '2026-12-01T10:00:00.000Z', answers: {} }) });
  let cut = 0;
  for (let round = 0; round < 12; round += 1) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', WRITER, resolve('src/store/store.ts'), dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let [said, wrong] = ['', ''];
    child.stderr.on('data', (d: Buffer) => { wrong += String(d); });
    const over = once(child, 'close');
    try {
      await new Promise<void>((ok, no) => { child.stdout.on('data', (d: Buffer) => { said += String(d); if (said.includes('\n')) ok(); }); child.once('close', () => no(new Error(`Писатель упал сам: ${wrong}`))); });
      // Каждый раз в другой миг записи.
      await new Promise((ok) => setTimeout(ok, round * 3));
    } finally { child.kill('SIGKILL'); }
    await over;
    const last = Number(said.trim().split('\n').at(-1));
    cut += readdirSync(heroes).filter((f) => f.endsWith('.tmp')).length;
    const raw = JSON.parse(readFileSync(join(heroes, 'hero-one.json'), 'utf8')) as Hero;
    const store = new Store(dir);
    const [h] = await store.heroes();
    expect(store.problems).toEqual([]);
    expect(h!.about).toBe(raw.about);
    // Запись, о которой ещё не успели сказать, тоже могла лечь.
    expect([last, last + 1]).toContain(Number(h!.about));
    expect(h!.summaries.ui).toHaveLength(SIZE + Number(h!.about));
    // Оборванный черновик убирает следующий запуск: в нём весь герой.
    expect(readdirSync(heroes).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  }
  // Хоть раз попали в середину записи, иначе тест ничего не доказал.
  expect(cut).toBeGreaterThan(0);
}, 60_000);
