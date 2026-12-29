import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { kitOf } from '../../src/core/checks.ts';
import { heroLevel } from '../../src/core/levels.ts';
import type { Hero } from '../../src/contract/state.ts';
import type { Answer, Stat, Verdict } from '../../src/core/types.ts';
import { commit, g, program, put } from '../helpers.ts';

const KIT = kitOf('app');

export interface World { root: string; data: string; bin: string; config: string; projects: string }

/** Папка этого прогона, одна на все файлы тестов: рядом могут идти чужие, общие данные и общая сборка роняли бы друг друга. */
const RUN = resolve('.e2e', `run-${process.env.PRPG_RUN ?? process.pid}`);
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
for (const d of existsSync('.e2e') ? readdirSync('.e2e') : []) { const pid = /^run-(\d+)$/.exec(d)?.[1]; if (pid && (Number(pid) === process.pid || !alive(Number(pid)))) rmSync(resolve('.e2e', d), { recursive: true, force: true }); }
/** Своя копия сборки: `dist` могут пересобрать посреди прогона. */
function build(): string {
  const to = join(RUN, 'app');
  if (!existsSync(to)) { cpSync('dist', join(to, 'dist'), { recursive: true }); copyFileSync('package.json', join(to, 'package.json')); }
  return to;
}

/** Копия Electron без иконки в Доке: обычная на каждый запуск показывает иконку и может забрать фокус у того, кто работает за Mac. Одна на все прогоны, место на диске почти не занимает. */
function electron(): string {
  const need = createRequire(import.meta.url);
  const own = need('electron') as unknown as string;
  if (process.platform !== 'darwin') return own;
  const to = resolve('.e2e', `Electron-${(need('electron/package.json') as { version: string }).version}.app`);
  if (!existsSync(to)) {
    mkdirSync(RUN, { recursive: true });
    const draft = join(RUN, 'Electron.app');
    execFileSync('/bin/cp', ['-cRp', resolve(own, '../../..'), draft]);
    execFileSync('/usr/bin/plutil', ['-replace', 'LSUIElement', '-bool', 'true', join(draft, 'Contents/Info.plist')]);
    // Соседний прогон мог успеть раньше: тогда берём его копию.
    try { renameSync(draft, to); } catch (e) { if (!existsSync(to)) throw e; }
  }
  return join(to, 'Contents/MacOS/Electron');
}

/** Отдельный мир: свои данные, свои программы, свой список проектов. Лежит в проекте: временные папки приложение продуктами не считает. */
export function world(name: string): World {
  const root = join(RUN, name);
  rmSync(root, { recursive: true, force: true });
  const w: World = { root, data: join(root, 'data'), bin: join(root, 'bin'), config: join(root, 'claude'), projects: join(root, 'projects') };
  for (const d of Object.values(w)) mkdirSync(d, { recursive: true });
  copyFileSync('tests/e2e/fake-claude.mjs', join(w.bin, 'claude'));
  chmodSync(join(w.bin, 'claude'), 0o755);
  writeFileSync(join(w.bin, 'package.json'), '{"type":"module"}');
  program(w.bin, 'codex', 'case "$1" in --version) echo "codex-cli 0.162.1";; login) echo "Not logged in" >&2; exit 1;; debug) echo \'{"models":[{"slug":"gpt-5.5","display_name":"GPT-5.5","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"},{"effort":"high"}]}]}\';; exec) echo "--ignore-user-config --ignore-rules --strict-config --output-schema --ephemeral";; esac');
  program(w.bin, 'gh', 'echo "not logged in" >&2; exit 4');
  return w;
}

export const plan = (w: World, p: object): void => writeFileSync(join(w.bin, 'plan.json'), JSON.stringify({ model: 'claude-opus-5-5', summary: 'Главное держится, но есть слабое место', file: 'src/sum.ts', line: 1, quote: 'export const sum', answers: { '*': { verdict: 'да', why: 'Найдено в коде' } }, attacks: [], ...p }));

export function project(w: World, name: string, files: Record<string, string | Buffer>, opened = true): string {
  const dir = join(w.projects, name);
  mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '-b', 'main');
  commit(dir, files);
  if (opened) put(w.config, { [`projects/${dir.replace(/[^\w]/g, '-')}/a.jsonl`]: `${JSON.stringify({ cwd: dir, type: 'user' })}\n` });
  return dir;
}

export const hero = (id: string, more: Partial<Hero>): Hero => ({
  version: 1, id: `hero-${id}`, name: id, about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'violet', sources: [], createdAt: '2026-12-01T10:00:00.000Z', answers: {}, summaries: {}, unreleased: false, assessedAt: null,
  assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null, ...more,
});
export function seed(w: World, heroes: Hero[], settings: object = { welcomed: true, net: false, last: { runner: 'claude', model: 'opus', effort: 'medium' } }): void {
  for (const h of heroes) put(w.data, { [`heroes/${h.id}.json`]: JSON.stringify(h) });
  put(w.data, { 'settings.json': JSON.stringify({ version: 1, welcomed: false, last: null, net: false, ...settings }) });
}

const RU: Record<string, Verdict> = { да: 'yes', почти: 'almost', нет: 'no', неизвестно: 'unknown', 'не подходит': 'na' };
/** Ответы продуктов-образцов: вид карточек как у живых продуктов. */
export function sample(key: 'c' | 'a' | 'd' | 'b'): Record<string, Answer> {
  const all = JSON.parse(readFileSync('tests/fixtures/answers.json', 'utf8')) as Record<string, Record<string, string>>;
  const at = new Date(Date.now() - 3_600_000).toISOString();
  return Object.fromEntries(Object.entries(all[key]!).map(([id, v]): [string, Answer] => {
    const c = KIT.checks.find((x) => x.id === id)!;
    const verdict = RU[v]!;
    return [id, {
      id, verdict, why: verdict === 'yes' ? 'Выполнено: нашли в коде и в истории.' : verdict === 'unknown' ? 'Записи о живой проверке не нашлось.' : `${c.todo}: сейчас этого нет.`, at, checkVersion: c.version, judge: { by: 'model', runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' },
      evidence: verdict === 'unknown' ? [] : [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum = (a: number, b: number): number => a + b;', status: 'verified' }],
    }];
  }));
}
export const levelOf = (h: Hero, stat: Stat): number | null => heroLevel(KIT, h.answers).stats[stat].level;

export interface Running { app: ElectronApplication; page: Page; opened: () => Promise<string[]>; close: () => Promise<void> }
export async function launch(w: World, o: { width?: number; height?: number; scheme?: 'light' | 'dark'; pick?: string; env?: Record<string, string> } = {}): Promise<Running> {
  const app = await _electron.launch({
    executablePath: electron(), args: [build()],
    env: { ...process.env as Record<string, string>, PRPG_DATA_DIR: w.data, PRPG_FAKE_BIN: w.bin, PRPG_HIDDEN: '1', PRPG_LANG: 'ru', CLAUDE_CONFIG_DIR: w.config, ...o.env },
  });
  const page = await app.firstWindow();
  await page.emulateMedia({ colorScheme: o.scheme ?? 'light' });
  // Наружу из теста ничего не открываем, выбор папки подменяем.
  await app.evaluate(({ shell, dialog, app: a, BrowserWindow, nativeTheme }, v) => {
    const list: string[] = [];
    (globalThis as { opened?: string[] }).opened = list;
    shell.openExternal = async (u: string) => { list.push(u); };
    shell.showItemInFolder = (p: string) => { list.push(p); };
    a.getApplicationNameForProtocol = () => 'Claude';
    dialog.showOpenDialog = (async () => ({ canceled: !v.pick, filePaths: v.pick ? [v.pick] : [] })) as never;
    nativeTheme.themeSource = v.scheme ?? 'light';
    BrowserWindow.getAllWindows()[0]!.setContentSize(v.width ?? 1280, v.height ?? 820);
  }, o);
  await page.waitForSelector('main h1, .pr-top, main h2');
  return { app, page, opened: () => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []), close: () => app.close() };
}

/** Что было на экране, когда тест упал: снимок и текст в `.e2e/failed`. */
export async function failed(r: Running, name: string): Promise<void> {
  const to = join(resolve('.e2e', 'failed'), name.replace(/[^\p{L}\d]+/gu, '-').slice(0, 60));
  mkdirSync(to, { recursive: true });
  await r.page.screenshot({ path: join(to, 'screen.png'), timeout: 5_000 }).catch(() => undefined);
  const seen = await Promise.race([r.page.evaluate(async () => ({ text: document.body.innerText, state: await window.prpg.call('state') })).catch(String), new Promise((ok) => setTimeout(ok, 5_000, 'окно не ответило'))]);
  writeFileSync(join(to, 'seen.json'), JSON.stringify(seen, null, 2));
}
