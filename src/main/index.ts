import { accessSync, constants, existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { app, autoUpdater, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, protocol, session, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import { METHODS, type Method } from '../contract/api.ts';
import type { AppState } from '../contract/state.ts';
import { isChatLink } from '../link/link.ts';
import { exists, readJson } from '../platform/files.ts';
import { Host } from './host.ts';
import { INDEX, isOwnPage, SCHEME, serve } from './scheme.ts';
import { createUpdater } from './updater.ts';
import { Updates, type Updater } from './updates.ts';

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
// Имя даёт `package.json`: у пробной сборки обновления оно своё, а с ним своя папка данных и свой ключ в Связке.
const NAME = app.getName();
// Подмена папки данных и программ — только для проверок несобранного приложения.
const testing = !app.isPackaged;
const hidden = testing && !!process.env.PRPG_HIDDEN;
const dataDir = (testing && process.env.PRPG_DATA_DIR) || join(app.getPath('appData'), NAME);
// Проверкам настоящая Связка ключей не нужна: она спросила бы пароль.
if (testing && process.env.PRPG_DATA_DIR) app.commandLine.appendSwitch('use-mock-keychain');
app.setPath('userData', join(dataDir, 'window'));

let host: Host | null = null;
let window: BrowserWindow | null = null;
let quitting = false;
let updates: Updates | null = null;
/** В меню попросили показать обновления, а страница ещё не слушает. */
let showUpdate = false;
let listening = false;
/** Куда просили перейти из меню, пока страница не слушала. */
let menuAsk: 'settings' | 'add' | null = null;

const background = (): string => (nativeTheme.shouldUseDarkColors ? '#1b1b1a' : '#fdfdfc');

function open(): void {
  const w = new BrowserWindow({
    width: 1200, height: 820, minWidth: 900, minHeight: 600, show: false, title: 'ProductRPG', backgroundColor: background(),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window = w;
  w.once('ready-to-show', () => { if (!hidden) w.show(); });
  w.on('closed', () => { window = null; });
  listening = false;
  w.webContents.on('did-start-loading', () => { listening = false; });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  let last = 0;
  w.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || w.isDestroyed() || Date.now() - last < 5_000) return;
    last = Date.now();
    w.webContents.reload();
  });
  void w.loadURL(INDEX);
}

function menu(): void {
  const items: MenuItemConstructorOptions[] = [
    { label: 'ProductRPG', submenu: [{ role: 'about', label: 'О ProductRPG' }, { label: 'Проверить обновления…', enabled: updates !== null && updates.view().phase !== 'source', click: askUpdate }, { type: 'separator' }, { label: 'Настройки…', accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: () => fromMenu('settings') }, { type: 'separator' }, { role: 'hide', label: 'Скрыть ProductRPG' }, { role: 'hideOthers', label: 'Скрыть остальные' }, { role: 'unhide', label: 'Показать все' }, { type: 'separator' }, { role: 'quit', label: 'Завершить ProductRPG' }] },
    // ⌘N и ⌘, ловит само окно и гасит: тогда меню не срабатывает второй раз. Без окна или до него сочетание доходит до меню.
    { label: 'Файл', submenu: [{ label: 'Новый герой…', accelerator: 'CmdOrCtrl+N', registerAccelerator: false, click: () => fromMenu('add') }] },
    { label: 'Правка', submenu: [{ role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' }, { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Скопировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выбрать всё' }] },
    { label: 'Вид', submenu: [{ role: 'resetZoom', label: 'Обычный размер' }, { role: 'zoomIn', label: 'Крупнее' }, { role: 'zoomOut', label: 'Мельче' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Во весь экран' }, ...(testing ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }] : [])] },
    { label: 'Окно', submenu: [{ role: 'minimize', label: 'Свернуть' }, { role: 'zoom', label: 'Увеличить' }, { role: 'close', label: 'Закрыть' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(items));
}

/** Запрос принимаем только от своей страницы в главном фрейме. */
const own = (e: IpcMainInvokeEvent): boolean => e.senderFrame !== null && e.senderFrame === e.sender.mainFrame && isOwnPage(e.senderFrame.url);
function handle(channel: string, job: (...a: unknown[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args: unknown[]) => {
    if (!own(e)) throw new Error('Чужая страница');
    return job(...args);
  });
}

function serveWindow(): void {
  handle('prpg:call', async (method, args) => {
    if (!METHODS.includes(method as Method) || !Array.isArray(args)) return { ok: false, error: 'Неизвестный запрос' };
    try { return { ok: true, value: await host!.call(method as string, args) }; } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  handle('prpg:pickFolder', async () => {
    const o = { properties: ['openDirectory' as const, 'createDirectory' as const], buttonLabel: 'Выбрать' };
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
  handle('prpg:restart', () => { host!.restart(); });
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
  handle('prpg:agent', () => agent());
  handle('prpg:copy', (text) => { if (typeof text === 'string') clipboard.writeText(text); });
}

const tell = (channel: string, value?: unknown): void => { if (window && !window.isDestroyed()) window.webContents.send(channel, value); };
const send = (s: AppState): void => tell('prpg:state', s);

/** Раздел «Обновления»: туда ведёт меню, и там причина, если обновиться не вышло. */
function showSettings(): void {
  if (window && listening) tell('prpg:showUpdate'); else showUpdate = true;
  if (!window) open(); else if (!hidden) window.show();
}
/** Пункт меню ведёт на экран окна. Пока окно не открыто или страница не слушает, просьба ждёт её первого вопроса об обновлении. */
function fromMenu(to: 'settings' | 'add'): void {
  if (window && listening) tell('prpg:menu', to); else menuAsk = to;
  if (!window) open(); else if (!hidden) window.show();
}
function askUpdate(): void { showSettings(); void updates!.check(); }

/** Читаем файл сами: сценарии могли не запуститься, а чинит такую версию только обновление. Испорченный файл обновлению не помеха, а нет файла — первый запуск ещё не пройден. */
async function autoUpdates(): Promise<boolean> {
  const path = join(dataDir, 'settings.json');
  const v = await readJson(path) ?? await readJson(`${path}.bak`) as unknown;
  if (typeof v !== 'object' || v === null) return exists(path);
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
async function startUpdates(): Promise<void> {
  updates = new Updates({
    current: app.getVersion(), updater: await loadUpdater().catch((e: unknown) => { console.error('Обновлятор не загрузился:', e); return null; }), readOnly: readOnly(), auto: autoUpdates, busy: async () => (await host?.busy()) ?? false,
    close: async () => { await host?.close(); },
    leaving: () => { quitting = true; },
    revive: () => { quitting = false; host?.restart(); showSettings(); },
    changed: (v) => tell('prpg:update', v),
  });
  updates.start();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } else if (host) open(); });
  app.on('activate', () => { if (!window && host) open(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', (e) => {
    if (quitting || !host) return;
    e.preventDefault();
    quitting = true;
    void host.close().finally(() => app.quit());
  });
  void app.whenReady().then(async () => {
    protocol.handle(SCHEME, (req) => serve(join(__dirname, '../ui'), req));
    session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    app.setAboutPanelOptions({ applicationName: 'ProductRPG', applicationVersion: app.getVersion(), copyright: 'Уровень нельзя получить. Его можно доказать' });
    await startUpdates();
    menu();
    serveWindow();
    host = new Host(dataDir, (testing && process.env.PRPG_FAKE_BIN) || '', app.getVersion(), send);
    open();
  });
}
