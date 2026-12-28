import { accessSync, constants, existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { format } from 'node:util';
import { app, autoUpdater, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, protocol, screen, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import { METHODS, NEW_ISSUE, type MenuPlace, type Method } from '../contract/api.ts';
import type { AppState } from '../contract/state.ts';
import { lang } from '../lang/index.ts';
import { isChatLink } from '../link/link.ts';
import { exists, readJson } from '../platform/files.ts';
import { Journal } from '../platform/journal.ts';
import { explain } from '../platform/trouble.ts';
import { placeOf, rememberPlace, savedPlace, SMALLEST } from './bounds.ts';
import { Host } from './host.ts';
import { Language } from './language.ts';
import { indexIn, isOwnPage, SCHEME, serve } from './scheme.ts';
import { createUpdater } from './updater.ts';
import { Updates, type Updater } from './updates.ts';
import { words } from './words/index.ts';

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
// Имя даёт `package.json`: у пробной сборки обновления оно своё, а с ним своя папка данных и свой ключ в Связке.
const NAME = app.getName();
// Подмена папки данных и программ — только для проверок несобранного приложения.
const testing = !app.isPackaged;
/** Пробная сборка обновления открывается сама и много раз подряд: окно мешало бы тому, кто работает за Mac. */
const hidden = NAME === 'ProductRPG Trial' || (testing && !!process.env.PRPG_HIDDEN);
const dataDir = (testing && process.env.PRPG_DATA_DIR) || join(app.getPath('appData'), NAME);
// Проверкам настоящая Связка ключей не нужна: она спросила бы пароль.
if (testing && process.env.PRPG_DATA_DIR) app.commandLine.appendSwitch('use-mock-keychain');
app.setPath('userData', join(dataDir, 'window'));

const journal = new Journal(join(dataDir, 'journal.log'));
const said = console.error.bind(console);
console.error = (...parts: unknown[]) => { said(...parts); journal.write('программа', format(...parts)); };
// Только записываем: сам сбой Electron обработает как раньше.
process.on('uncaughtExceptionMonitor', (e) => journal.write('программа', format(e)));
/** Показать журнал. Сбоев могло не быть, и файла тогда нет: начинаем его, чтобы было что показать. */
function showJournal(): void {
  if (!existsSync(journal.path)) journal.write('программа', 'сбоев не было');
  if (existsSync(journal.path)) shell.showItemInFolder(journal.path); else shell.showItemInFolder(dataDir);
}
const LICENSES = app.isPackaged ? join(process.resourcesPath, 'LICENSES.libraries.txt') : join(__dirname, '../licenses.txt');

let host: Host | null = null;
let window: BrowserWindow | null = null;
/** Уже выходим: пишем последнее или спрашиваем, что с ним делать. */
let quitting = false;
/** Записано или решено закрыть так: теперь выход не держим. */
let mayLeave = false;
let updates: Updates | null = null;
/** В меню попросили показать обновления, а страница ещё не слушает. */
let showUpdate = false;
let listening = false;
/** Куда просили перейти из меню, пока страница не слушала. */
let menuAsk: MenuPlace | null = null;

const background = (): string => (nativeTheme.shouldUseDarkColors ? '#1b1b1a' : '#fdfdfc');

/** Где окно стояло в прошлый раз. */
let place: unknown;

function open(): void {
  const w = new BrowserWindow({
    ...placeOf(place, [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((d) => d.workArea)), minWidth: SMALLEST.width, minHeight: SMALLEST.height, show: false, title: 'ProductRPG', backgroundColor: background(),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window = w;
  rememberPlace(w, dataDir, (now) => { place = now; });
  w.once('ready-to-show', () => { if (!hidden) w.show(); });
  w.on('closed', () => { window = null; });
  listening = false;
  w.webContents.on('did-start-loading', () => { listening = false; });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.on('console-message', (e) => { if (e.level === 'error') journal.write('окно', `${e.message} (${e.sourceId}:${e.lineNumber})`); });
  let last = 0;
  w.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit') journal.write('окно', `закрылось само: ${d.reason}, код ${d.exitCode}`);
    if (d.reason === 'clean-exit' || w.isDestroyed() || Date.now() - last < 5_000) return;
    last = Date.now();
    w.webContents.reload();
  });
  void w.loadURL(indexIn(lang()));
}

function menu(): void {
  const m = words().menu;
  const items: MenuItemConstructorOptions[] = [
    { label: 'ProductRPG', submenu: [{ role: 'about', label: m.about }, { label: m.update, enabled: updates !== null && updates.view().phase !== 'source', click: askUpdate }, { type: 'separator' }, { label: m.settings, accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: () => fromMenu('settings') }, { type: 'separator' }, { role: 'hide', label: m.hide }, { role: 'hideOthers', label: m.hideOthers }, { role: 'unhide', label: m.unhide }, { type: 'separator' }, { role: 'quit', label: m.quit }] },
    // ⌘N, ⌘, и ⇧⌘H ловит само окно и гасит: тогда меню не срабатывает второй раз. Без окна или до него сочетание доходит до меню.
    { label: m.file, submenu: [{ label: m.add, accelerator: 'CmdOrCtrl+N', registerAccelerator: false, click: () => fromMenu('add') }] },
    { label: m.edit, submenu: [{ role: 'undo', label: m.undo }, { role: 'redo', label: m.redo }, { type: 'separator' }, { role: 'cut', label: m.cut }, { role: 'copy', label: m.copy }, { role: 'paste', label: m.paste }, { role: 'selectAll', label: m.selectAll }] },
    { label: m.view, submenu: [{ label: m.armory, accelerator: 'CmdOrCtrl+Shift+H', registerAccelerator: false, click: () => fromMenu('armory') }, { type: 'separator' }, { role: 'resetZoom', label: m.resetZoom }, { role: 'zoomIn', label: m.zoomIn }, { role: 'zoomOut', label: m.zoomOut }, { type: 'separator' }, { role: 'togglefullscreen', label: m.fullscreen }, ...(testing ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }] : [])] },
    { label: m.window, submenu: [{ role: 'minimize', label: m.minimize }, { role: 'zoom', label: m.zoom }, { role: 'close', label: m.close }] },
    { role: 'help', label: m.help, submenu: [{ label: m.issue, click: () => { void shell.openExternal(NEW_ISSUE); } }, { label: m.journal, click: showJournal }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(items));
}

/** Запрос принимаем только от своей страницы в главном фрейме. */
const own = (e: IpcMainInvokeEvent | IpcMainEvent): boolean => e.senderFrame !== null && e.senderFrame === e.sender.mainFrame && isOwnPage(e.senderFrame.url);
function handle(channel: string, job: (...a: unknown[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args: unknown[]) => {
    if (!own(e)) throw new Error(words().request.foreign);
    return job(...args);
  });
}

function serveWindow(): void {
  handle('prpg:call', async (method, args) => {
    if (!METHODS.includes(method as Method) || !Array.isArray(args)) return { ok: false, error: words().request.unknown };
    try { return { ok: true, value: await host!.call(method as string, args) }; } catch (e) { return { ok: false, error: explain(e) }; }
  });
  handle('prpg:pickFolder', async () => {
    const o = { properties: ['openDirectory' as const, 'createDirectory' as const], buttonLabel: words().choose };
    const r = window ? await dialog.showOpenDialog(window, o) : await dialog.showOpenDialog(o);
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  handle('prpg:openChat', async (url) => {
    if (typeof url !== 'string' || !isChatLink(url) || !app.getApplicationNameForProtocol('claude://')) return false;
    await shell.openExternal(url);
    return true;
  });
  handle('prpg:openWeb', async (url) => { if (typeof url === 'string' && /^https:\/\//.test(url)) await shell.openExternal(url); });
  // Только показать в Finder: открыть файл значило бы запустить его.
  handle('prpg:reveal', (path) => { if (typeof path === 'string' && isAbsolute(path) && existsSync(path)) shell.showItemInFolder(path); });
  // Уже выходим или ставим обновление: сценарии дописывают последнее, поднимать их не нужно.
  handle('prpg:restart', () => (quitting || updates!.view().phase === 'installing' ? undefined : host!.reopen((why) => tryAgain(why, true))));
  handle('prpg:language', async (choice) => { try { await language.change(choice); return null; } catch (e) { return explain(e); } });
  handle('prpg:update', () => {
    listening = true;
    if (showUpdate) { showUpdate = false; window?.webContents.send('prpg:showUpdate'); }
    if (menuAsk) { window?.webContents.send('prpg:menu', menuAsk); menuAsk = null; }
    return updates!.view();
  });
  handle('prpg:checkUpdate', () => updates!.check());
  handle('prpg:downloadUpdate', () => updates!.download());
  handle('prpg:cancelUpdate', () => updates!.cancel());
  handle('prpg:installUpdate', () => updates!.install());
  handle('prpg:journal', showJournal);
  // Путь свой, из окна он не приходит. `openPath` отвечает текстом ошибки, пусто — открылось.
  handle('prpg:licenses', async () => existsSync(LICENSES) && (await shell.openPath(LICENSES)) === '');
  handle('prpg:agent', () => agent());
  handle('prpg:copy', async (text) => { if (typeof text === 'string') await clipboard.writeText(text); });
}

const tell = (channel: string, value?: unknown): void => { if (window && !window.isDestroyed()) window.webContents.send(channel, value); };
const send = (s: AppState): void => tell('prpg:state', s);

/** Раздел «Обновления»: туда ведёт меню, и там причина, если обновиться не вышло. */
function showSettings(): void {
  if (window && listening) tell('prpg:showUpdate'); else showUpdate = true;
  if (!window) open(); else if (!hidden) window.show();
}
/** Пункт меню ведёт на экран окна. Пока окно не открыто или страница не слушает, просьба ждёт её первого вопроса об обновлении. */
function fromMenu(to: MenuPlace): void {
  if (window && listening) tell('prpg:menu', to); else menuAsk = to;
  if (!window) open(); else if (!hidden) window.show();
}
function askUpdate(): void { showSettings(); void updates!.check(); }

/** Как в хранилище: файл, в котором не настройки, испорчен, и берём копию. */
async function savedSettings(): Promise<unknown> { const path = join(dataDir, 'settings.json'); const v = await readJson(path); return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : readJson(`${path}.bak`); }
/** Первый язык Mac. Проверкам свой: иначе они зависели бы от настроек того, кто их запускает. */
const firstLanguage = (): string | undefined => (testing && process.env.PRPG_LANG) || app.getPreferredSystemLanguages()[0];
const aboutPanel = (): void => app.setAboutPanelOptions({ applicationName: 'ProductRPG', applicationVersion: app.getVersion(), copyright: words().about });
const language = new Language({
  first: firstLanguage, updating: () => updates?.view().phase === 'installing', quitting: () => quitting,
  save: (choice, over) => host!.language(choice, over),
  saved: savedSettings,
  close: async () => { await host?.close(tryAgain); },
  // Окно грузим заново целиком: словарь страница выбирает один раз, при загрузке.
  reopen: (changed) => { host!.speak(lang()); host!.restart(); if (!changed) return; menu(); aboutPanel(); if (window && !window.isDestroyed()) void window.loadURL(indexIn(lang())); },
});
/** Читаем файл сами: сценарии могли не запуститься, а чинит такую версию только обновление. Испорченный файл обновлению не помеха, а нет файла — первый запуск ещё не пройден. */
async function autoUpdates(): Promise<boolean> {
  const v = await savedSettings();
  if (typeof v !== 'object' || v === null) return exists(join(dataDir, 'settings.json'));
  const s = v as { welcomed?: unknown; updates?: unknown };
  return s.welcomed === true && s.updates !== false;
}
function readOnly(): boolean {
  try { accessSync(app.getPath('exe'), constants.W_OK); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EROFS'; }
}
/** Чем агент подключается к нам. С диска или из временной папки macOS путь скоро пропадёт: такого не даём. В несобранном приложении программа не знает, где данные, и путь к сокету даём сами. */
function agent(): { command: string; args: string[] } | null {
  if (readOnly()) return null;
  return app.isPackaged ? { command: join(dirname(app.getPath('exe')), 'productrpg-mcp'), args: [] } : { command: join(__dirname, '../agents/productrpg-mcp'), args: ['--socket', join(dataDir, 'agents/mcp.sock')] };
}
/** Файл с адресом ленты есть только в сборке выпуска. Своя сборка из исходников сама себя не заменит. */
async function loadUpdater(): Promise<Updater | null> {
  const fake = testing && process.env.PRPG_UPDATE_CONFIG;
  if (!fake && (!app.isPackaged || !existsSync(join(process.resourcesPath, 'app-update.yml')))) return null;
  const { autoUpdater: lib, CancellationToken } = await import('electron-updater');
  if (fake) { lib.forceDevUpdateConfig = true; lib.updateConfigPath = fake; }
  return createUpdater(lib, autoUpdater, () => new CancellationToken());
}
/** Сколько ждём окно: зависшее не должно держать выход. */
const SETTLE = 1_000;
/** Дать окну дописать набранное: сценарии после этого уже ничего не примут. */
function settle(): Promise<void> {
  return new Promise((done) => {
    if (!window || window.isDestroyed() || window.webContents.isCrashed()) { done(); return; }
    const end = (): void => { clearTimeout(late); ipcMain.off('prpg:saved', heard); done(); };
    const heard = (e: IpcMainEvent): void => { if (own(e)) end(); };
    const late = setTimeout(end, SETTLE);
    ipcMain.on('prpg:saved', heard);
    tell('prpg:leaving');
  });
}
/** Выходим или открываем данные заново (`reopening`), а последнее не записалось: молча терять оценку нельзя. */
async function tryAgain(why: string, reopening = false): Promise<boolean> {
  const w = { ...words().unsaved, ...(reopening ? words().unsaved.reopen : {}) };
  const o = { type: 'warning' as const, message: w.title, detail: w.text(why), buttons: [w.again, w.leave], defaultId: 0, cancelId: 0 };
  const r = window ? await dialog.showMessageBox(window, o) : await dialog.showMessageBox(o);
  return r.response === 0;
}
async function startUpdates(): Promise<void> {
  updates = new Updates({
    current: app.getVersion(), updater: await loadUpdater().catch((e: unknown) => { console.error('Обновлятор не загрузился:', e); return null; }), readOnly: readOnly(), auto: autoUpdates, busy: async () => language.changing || ((await host?.busy()) ?? false),
    close: async () => { await settle(); await host?.close(tryAgain); },
    leaving: () => { quitting = true; mayLeave = true; },
    revive: () => { quitting = false; mayLeave = false; host?.restart(); showSettings(); },
    changed: (v) => tell('prpg:update', v),
    ...(testing && Number(process.env.PRPG_CHECK_WAIT) > 0 ? { checkWait: Number(process.env.PRPG_CHECK_WAIT) } : {}),
  });
  updates.start();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } else if (host) open(); });
  app.on('activate', () => { if (!window && host) open(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', (e) => {
    if (mayLeave || !host) return;
    // И второй ⌘Q тоже держим: он закрыл бы программу, пока она пишет или спрашивает.
    e.preventDefault();
    if (quitting) return;
    quitting = true;
    void settle().then(() => host!.close(tryAgain)).finally(() => { mayLeave = true; app.quit(); });
  });
  void app.whenReady().then(async () => {
    protocol.handle(SCHEME, (req) => serve(join(__dirname, '../ui'), req));
    session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    Language.start(await savedSettings(), firstLanguage());
    aboutPanel();
    place = await savedPlace(dataDir);
    await startUpdates();
    menu();
    serveWindow();
    host = new Host(dataDir, (testing && process.env.PRPG_FAKE_BIN) || '', app.getVersion(), lang(), send, (text) => journal.write('работа', text));
    open();
  });
}
