/**
 * Настоящее обновление на этом Mac: пробные сборки, лента здесь же, подпись сверяет macOS. Наружу ничего не уходит.
 *
 *   npm run build
 *   node scripts/release-mac.ts trial 0.1.1 http://127.0.0.1:18765 <папка>/old
 *   node scripts/release-mac.ts trial 0.1.2 http://127.0.0.1:18765 <папка>/new
 *   node scripts/release-mac.ts trial 0.1.2 http://127.0.0.1:18765 <папка>/foreign --foreign
 *   npx vite-node scripts/update-trial.ts <папка> [сценарий…]
 *
 * Сценарии `draft` и `github` идут через настоящие выпуски и только по имени: сборки для них делает `trial <версия> github <папка>`.
 * Черновик на GitHub есть — `draft`, опубликован — `github`. Публикует владелец или по его слову.
 *
 * Обязательна перед каждым выпуском: сломанное обновление другим обновлением не починить.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { ApiId } from '../src/core/types.ts';
import { fakeApi, probe } from '../tests/fakeApi.ts';
import { agentUser } from '../tests/agentUser.ts';
import { hero } from '../tests/e2e/world.ts';

const [root, ...only] = process.argv.slice(2);
if (!root) throw new Error('Нужна папка с пробными сборками old, new и foreign');
const NAME = 'ProductRPG Trial';
const made = (dir: string): string => /^version: (\S+)$/m.exec(readFileSync(join(resolve(root), dir, 'latest-mac.yml'), 'utf8'))![1]!;
const [OLD, NEW] = [made('old'), made('new')];
const library = join(homedir(), 'Library');
const data = join(library, 'Application Support', NAME);
/** Следы пробной программы. Настоящая живёт под другим именем, её здесь нет. */
const traces = [data, ...['Caches/product-rpg-trial-updater', 'Caches/app.productrpg.trial', 'Caches/app.productrpg.trial.ShipIt', 'HTTPStorages/app.productrpg.trial', 'Preferences/app.productrpg.trial.plist', 'Saved Application State/app.productrpg.trial.savedState'].map((p) => join(library, p))];
const clean = (): void => {
  spawnSync('/bin/launchctl', ['remove', 'app.productrpg.trial.ShipIt'], { stdio: 'ignore' });
  for (const t of traces) rmSync(t, { recursive: true, force: true });
};
const wait = (ms: number): Promise<void> => new Promise((ok) => { setTimeout(ok, ms); });
async function until<T>(what: string, job: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) { const v = await Promise.resolve().then(job).catch(() => null); if (v) return v; }
  throw new Error(`Не дождались: ${what}`);
}
const same = (what: string, got: unknown, want: unknown): void => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} вместо ${JSON.stringify(want)}`); };

type Feed = 'good' | 'foreign' | 'cut' | 'drop' | 'hang';
let feed: Feed = 'good';
/** Сколько начатых и не законченных загрузок программа оборвала сама. */
let left = 0;
const server = createServer((q, a) => {
  const dir = join(resolve(root), feed === 'foreign' ? 'foreign' : 'new');
  const file = join(dir, basename(decodeURIComponent(new URL(q.url!, 'http://x').pathname)));
  if (!existsSync(file)) { a.writeHead(404); a.end(); return; }
  if (!file.endsWith('.zip')) { a.end(readFileSync(file)); return; }
  const { size } = statSync(file);
  if (feed === 'cut') { a.writeHead(200, { 'Content-Length': 5_000_000 }); createReadStream(file, { end: 4_999_999 }).pipe(a); return; }
  a.writeHead(200, { 'Content-Length': size });
  if (feed === 'drop') { createReadStream(file, { end: 9_999_999 }).on('end', () => a.destroy()).pipe(a, { end: false }); return; }
  if (feed === 'hang') { a.on('close', () => { left += 1; }); createReadStream(file, { end: 9_999_999 }).pipe(a, { end: false }); return; }
  createReadStream(file).pipe(a);
});
await new Promise<void>((ok) => { server.listen(18765, '127.0.0.1', ok); });
const KEY = 'trial-key-not-real';
const service = await fakeApi((_n, s) => probe(s), { key: KEY, models: [{ id: 'deep-1' }] });

let app = '';
let browser: Browser | null = null;
const version = (): string => execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
/** Только сама программа: рядом с ней лежит `productrpg-mcp`, которую держит агент. */
const pids = (): number[] => spawnSync('/usr/bin/pgrep', ['-f', join(app, 'Contents/MacOS', NAME).replace(/[^\w/ ]/g, '\\$&')], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);
/** Так же программа завершается по ⌘Q: через `before-quit`. */
const ask = (): void => { for (const p of pids()) try { process.kill(p, 'SIGTERM'); } catch { /* уже вышла */ } };
async function quit(): Promise<void> { await browser?.close().catch(() => undefined); browser = null; ask(); await until('программа завершилась', () => pids().length === 0, 15_000); }
async function open(): Promise<Page> {
  execFileSync('/usr/bin/open', ['-n', '-g', '-j', app, '--args', '--remote-debugging-port=18766']);
  browser = await until('окно открылось', () => chromium.connectOverCDP('http://127.0.0.1:18766'));
  return until('страница', () => browser!.contexts()[0]?.pages()[0]);
}
const text = (p: Page, t: string | RegExp, timeout = 40_000): Promise<void> => p.getByText(t).first().waitFor({ timeout });
const part = (p: Page, name: RegExp): Promise<void> => p.locator('.pr-set-nav').getByRole('button', { name }).click();
const settings = async (p: Page): Promise<void> => { await p.getByRole('button', { name: 'Настройки' }).click(); await part(p, /^О программе/); };
async function ready(p: Page): Promise<void> { await p.getByRole('button', { name: 'Проверить обновления' }).click(); await text(p, `Версия ${NEW} готова`); }
async function connect(p: Page): Promise<ApiId> { return p.evaluate(([url, key]) => window.prpg.call('addApi', { name: 'Проба', url: url!, key: key!, model: 'deep-1' }), [service.url, KEY]); }
/** Новая версия открыла те же данные и сама расшифровала ключ. Спроси Связка пароль, ответа бы не было. */
async function kept(id: ApiId): Promise<void> {
  const p = await open();
  const s = await until('ключ прочитан', async () => { const x = await p.evaluate(() => window.prpg.call('state')); return x.runners.find((r) => r.id === id)?.state === 'ready' ? x : null; });
  same('герои', s.heroes.map((h) => h.name), ['Первый']);
  same('версия в окне', (await p.evaluate(() => window.prpg.update())).version, NEW);
  await quit();
}
const signed = (): void => { execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' }); };
const updated = (): Promise<unknown> => until('на диске новая', () => version() === NEW);

const cases: Record<string, () => Promise<void>> = {
  async button() {
    const p = await open(); const id = await connect(p); await settings(p); await ready(p);
    await p.getByRole('button', { name: 'Перезапустить и обновить' }).click();
    await updated(); await until('открылась сама', () => pids().length > 0); signed(); await wait(1_500); await quit(); await kept(id);
  },
  async quit() {
    const p = await open(); const id = await connect(p); await settings(p); await ready(p);
    await part(p, /^Данные и сеть/); await p.getByText('Сверяться с интернетом').click(); await quit(); await updated(); signed(); await wait(1_500);
    same('после ⌘Q сама не открывается', pids().length, 0);
    same('последняя правка записана', (JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8')) as { net: boolean }).net, true);
    await kept(id);
  },
  /** Чат агента держит `productrpg-mcp` из прежней версии: обновлению он не мешает, а после него говорит с новой. */
  async agent() {
    const p = await open(); const id = await connect(p);
    await p.evaluate(async () => { await window.prpg.call('saveSettings', { agents: true }); await window.prpg.call('saveSettings', { agentsAll: true }); });
    const u = agentUser(spawn((await p.evaluate(() => window.prpg.agent()))!.command, { cwd: homedir() }));
    try {
      const sees = async (): Promise<boolean> => (await u.tool('list_heroes')).text.includes('Первый');
      same('агент видит героя', await sees(), true);
      await settings(p); await ready(p); await p.getByRole('button', { name: 'Перезапустить и обновить' }).click();
      await updated(); await until('открылась сама', () => pids().length > 0); signed();
      await until('агент видит героя после обновления', sees); same('агент не перезапускался', u.child.exitCode, null);
      await wait(1_500); await quit(); same('без программы агент получает объяснение', (await u.tool('list_heroes')).bad, true);
    } finally { u.child.kill(); }
    await kept(id);
  },
  /** Нажали «Обновить» и сразу ⌘Q. */
  async both() {
    const p = await open(); const id = await connect(p); await settings(p); await ready(p);
    await p.getByRole('button', { name: 'Перезапустить и обновить' }).click(); ask();
    await updated(); signed(); await wait(2_500); if (pids().length) await quit(); await kept(id);
  },
  /** Черновик программе не виден: выпуск можно готовить, никого не обновив. */
  async draft() {
    const p = await open(); await settings(p); await p.getByRole('button', { name: 'Проверить обновления' }).click();
    await text(p, /Не удалось проверить|Последняя/);
    // Без сети не увидели бы и опубликованный.
    if (await p.getByText('нет связи с GitHub').count()) throw new Error('GitHub не ответил, проверка ничего не доказала');
    same('версия на диске', version(), OLD); await quit();
  },
  async github() {
    const p = await open(); const id = await connect(p); await settings(p); await p.getByRole('button', { name: 'Проверить обновления' }).click();
    await text(p, `Версия ${NEW} готова`, 300_000); await p.getByRole('button', { name: 'Перезапустить и обновить' }).click();
    await updated(); await until('открылась сама', () => pids().length > 0); signed(); await wait(1_500); await quit(); await kept(id);
  },
  /** Отменили загрузку, потом сверку подписи: соединение оборвано, прежняя версия цела, новая загрузка доходит до конца. */
  async cancel() {
    feed = 'hang'; left = 0;
    const p = await open(); await settings(p); await p.getByRole('button', { name: 'Проверить обновления' }).click(); await p.getByRole('progressbar').waitFor();
    const stop = p.getByRole('button', { name: 'Отменить' }); const again = p.getByRole('button', { name: 'Скачать', exact: true });
    await wait(1_000); await stop.click(); await again.waitFor(); await until('загрузка оборвана', () => left === 1, 5_000);
    feed = 'good'; await again.click(); await text(p, `Скачали ${NEW}`); await stop.click(); await wait(3_000);
    // macOS могла успеть забрать файл: тогда версия честно готова, иначе её можно скачать снова.
    const taken = (await p.evaluate(() => window.prpg.update())).phase; console.log(`  сверку отменили: ${taken}`);
    if (taken !== 'ready') { same('после отмены', taken, 'found'); same('версия на диске', version(), OLD); await again.click(); }
    await text(p, `Версия ${NEW} готова`); await p.getByRole('button', { name: 'Перезапустить и обновить' }).click(); await updated(); await until('открылась сама', () => pids().length > 0); signed(); await wait(1_500); await quit();
  },
  foreign: () => refused('foreign', `Не удалось поставить ${NEW}: подпись не сошлась`),
  cut: () => refused('cut', `Не удалось скачать ${NEW}: файл пришёл повреждённым`),
  drop: () => refused('drop', `Не удалось скачать ${NEW}: нет связи с GitHub`),
  async broken() {
    const locked = join(data, 'snapshots', 'old'); mkdirSync(locked, { recursive: true }); writeFileSync(join(locked, 'a'), ''); chmodSync(locked, 0o500);
    try {
      const p = await open(); await text(p, 'Данные героев не открылись'); await ready(p);
      await p.getByRole('button', { name: 'Перезапустить и обновить' }).click(); await updated(); await until('открылась сама', () => pids().length > 0); await wait(1_500); await quit();
    } finally { chmodSync(locked, 0o700); }
    const p = await open(); await text(p, 'Первый'); await quit();
  },
};
/** Плохое не ставится, прежняя версия цела, данные на месте, а исправная лента потом срабатывает. */
async function refused(kind: Feed, why: string): Promise<void> {
  feed = kind;
  const p = await open(); await settings(p); await p.getByRole('button', { name: 'Проверить обновления' }).click(); await text(p, why);
  same('версия на диске', version(), OLD); signed();
  feed = 'good'; await p.getByRole('button', { name: 'Повторить' }).click(); await text(p, `Версия ${NEW} готова`); await quit(); await updated();
}

let bad = 0;
try {
  for (const [name, job] of Object.entries(cases)) {
    if (only.length ? !only.includes(name) : name === 'draft' || name === 'github') continue;
    const began = Date.now(); feed = 'good'; clean();
    const home = join(resolve(root), `run-${name}`); rmSync(home, { recursive: true, force: true }); mkdirSync(join(data, 'heroes'), { recursive: true });
    app = join(home, `${NAME}.app`); execFileSync('/usr/bin/ditto', [join(resolve(root), 'old/mac-arm64', `${NAME}.app`), app]);
    writeFileSync(join(data, 'settings.json'), JSON.stringify({ version: 1, welcomed: true, net: false, last: null }));
    writeFileSync(join(data, 'heroes/hero-one.json'), JSON.stringify(hero('one', { name: 'Первый' })));
    try { await job(); console.log(`✓ ${name} ${Math.round((Date.now() - began) / 1000)} с`); } catch (e) {
      bad += 1; console.log(`× ${name}: ${e instanceof Error ? e.message : String(e)}`);
      const p = (browser as Browser | null)?.contexts()[0]?.pages()[0];
      if (p) console.log(`  на экране: ${(await p.evaluate(() => document.body.innerText).catch(String)).replace(/\s+/g, ' ').slice(-500)}`);
      // Живая программа испортила бы следующие сценарии.
      await quit();
    }
    rmSync(home, { recursive: true, force: true });
  }
} finally {
  server.closeAllConnections(); server.close(); await service.close(); clean();
  spawnSync('/usr/bin/security', ['delete-generic-password', '-s', `${NAME} Safe Storage`], { stdio: 'ignore' });
}
if (bad) process.exitCode = 1;
