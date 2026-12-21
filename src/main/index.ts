import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, protocol, session, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import { METHODS, type Method } from '../contract/api.ts';
import type { AppState } from '../contract/state.ts';
import { isChatLink } from '../link/link.ts';
import { Host } from './host.ts';
import { INDEX, isOwnPage, SCHEME, serve } from './scheme.ts';

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
app.setName('ProductRPG');
// Подмена папки данных и программ — только для проверок несобранного приложения.
const testing = !app.isPackaged;
const dataDir = (testing && process.env.PRPG_DATA_DIR) || join(app.getPath('appData'), 'ProductRPG');
// Проверкам настоящая Связка ключей не нужна: она спросила бы пароль.
if (testing && process.env.PRPG_DATA_DIR) app.commandLine.appendSwitch('use-mock-keychain');
app.setPath('userData', join(dataDir, 'window'));

let host: Host | null = null;
let window: BrowserWindow | null = null;
let quitting = false;

const background = (): string => (nativeTheme.shouldUseDarkColors ? '#1c1d20' : '#fdfdfc');

function open(): void {
  const w = new BrowserWindow({
    width: 1200, height: 820, minWidth: 900, minHeight: 600, show: false, title: 'ProductRPG', backgroundColor: background(),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window = w;
  w.once('ready-to-show', () => { if (!(testing && process.env.PRPG_HIDDEN)) w.show(); });
  w.on('closed', () => { window = null; });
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
    { label: 'ProductRPG', submenu: [{ role: 'about', label: 'О ProductRPG' }, { type: 'separator' }, { role: 'hide', label: 'Скрыть ProductRPG' }, { role: 'hideOthers', label: 'Скрыть остальные' }, { role: 'unhide', label: 'Показать все' }, { type: 'separator' }, { role: 'quit', label: 'Завершить ProductRPG' }] },
    { label: 'Правка', submenu: [{ role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' }, { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Скопировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выбрать всё' }] },
    { label: 'Вид', submenu: [{ role: 'resetZoom', label: 'Обычный размер' }, { role: 'zoomIn', label: 'Крупнее' }, { role: 'zoomOut', label: 'Мельче' }, ...(testing ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }] : [])] },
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
  handle('prpg:copy', (text) => { if (typeof text === 'string') clipboard.writeText(text); });
}

const send = (s: AppState): void => { if (window && !window.isDestroyed()) window.webContents.send('prpg:state', s); };

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } else open(); });
  app.on('activate', () => { if (!window && host) open(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', (e) => {
    if (quitting || !host) return;
    e.preventDefault();
    quitting = true;
    void host.close().finally(() => app.quit());
  });
  void app.whenReady().then(() => {
    protocol.handle(SCHEME, (req) => serve(join(__dirname, '../ui'), req));
    session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    app.setAboutPanelOptions({ applicationName: 'ProductRPG', applicationVersion: app.getVersion(), copyright: 'Уровень нельзя получить. Его можно доказать' });
    menu();
    serveWindow();
    host = new Host(dataDir, (testing && process.env.PRPG_FAKE_BIN) || '', send);
    open();
  });
}
