import type { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import type { AppUpdater } from 'electron-updater';
import type { Updater } from './updates.ts';

/** `electron-updater` подписывает каждую проверку постоянным номером установки. У нас он у всех одинаковый: узнать по нему человека нельзя. */
export const SAME_ID = '00000000-0000-0000-0000-000000000000';

type Lib = Pick<AppUpdater, 'autoDownload' | 'autoInstallOnAppQuit' | 'allowDowngrade' | 'allowPrerelease' | 'disableDifferentialDownload' | 'requestHeaders' | 'logger' | 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'>
  & { once(e: 'update-downloaded', f: () => void): unknown; on(e: 'error', f: (e: Error) => void): unknown; on(e: 'download-progress', f: (p: { percent: number }) => void): unknown };
interface Token { cancel(): void }
interface Request { abort(): void }

/** Обновлятор поверх `electron-updater`. `native` — встроенный в Electron: только он знает, что macOS сверила подпись. */
export function createUpdater(lib: Lib, native: Pick<EventEmitter, 'on'>, token: () => Token): Updater {
  lib.logger = null;
  // Сначала смотрим на номер, потом качаем сами.
  lib.autoDownload = false;
  // Без этого macOS сверяла бы подпись уже после закрытия сценариев.
  lib.autoInstallOnAppQuit = true;
  lib.allowDowngrade = false;
  lib.allowPrerelease = false;
  lib.disableDifferentialDownload = true;
  lib.requestHeaders = { 'x-user-staging-id': SAME_ID };
  // Отменяя, обновлятор перестаёт ждать, но сам запрос не обрывает: загрузка шла бы дальше. Запоминаем запросы и обрываем их.
  // Конца запроса не слушаем: `close` у Electron приходит, едва запрос ушёл, а обрыв законченного ничего не меняет.
  let live: Request[] = [];
  const { httpExecutor: web } = lib as unknown as { httpExecutor?: { createRequest(...a: unknown[]): Request } };
  if (web) {
    const make = web.createRequest.bind(web);
    web.createRequest = (...a) => { const r = make(...a); live.push(r); return r; };
  }
  const hangUp = (): void => { for (const r of live) r.abort(); live = []; };
  let percent: (n: number) => void = () => undefined;
  lib.on('download-progress', (p) => percent(p.percent));
  return {
    async check() {
      live = [];
      const r = await lib.checkForUpdates();
      if (!r) throw new Error('Обновлятор не ответил');
      return { version: r.updateInfo.version, fits: r.isUpdateAvailable };
    },
    // Поле закрытое, но другого пути нет: иначе следующая проверка вернула бы эту же. Версия закреплена, поведение держит `npm run e2e`.
    drop() { (lib as unknown as { checkForUpdatesPromise: unknown }).checkForUpdatesPromise = null; hangUp(); },
    download(onPercent) {
      live = [];
      const t = token();
      percent = onPercent;
      // Своё обещание обновлятор выполняет, только когда файл заберёт macOS, а «на диске» сообщает событием.
      let over: Promise<unknown> = Promise.resolve();
      const done = new Promise<void>((ok, no) => { lib.once('update-downloaded', ok); over = lib.downloadUpdate(t as never).then(() => ok(), no); });
      return {
        done, over,
        cancel() {
          t.cancel();
          hangUp();
          // Скачанное macOS забирает с местного сервера обновлятора: обрываем и его, пока она не забрала. Поле закрытое, как и выше.
          const { server } = lib as unknown as { server?: Pick<Server, 'close' | 'closeAllConnections'> };
          server?.close();
          server?.closeAllConnections();
        },
      };
    },
    onReady: (f) => { native.on('update-downloaded', f); },
    onError: (f) => { lib.on('error', f); },
    install: () => lib.quitAndInstall(),
  };
}
