import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateView } from '../src/contract/state.ts';
import { createUpdater, SAME_ID } from '../src/main/updater.ts';
import { CHECK_WAIT, EVERY, FIRST, INSTALL_WAIT, LEAVE_WAIT, newer, STALL, TICK, Updates, VERIFY_WAIT, whyOf, type Updater, type UpdatesDeps } from '../src/main/updates.ts';

const later = <T>(): { p: Promise<T>; ok: (v: T) => void; no: (e: Error) => void } => { let ok!: (v: T) => void; let no!: (e: Error) => void; const p = new Promise<T>((a, b) => { ok = a; no = b; }); return { p, ok, no }; };

function make(more: Partial<UpdatesDeps> = {}) {
  const s = { answer: later<string>(), file: later<void>(), percent: (_: number): void => undefined, ready: (): void => undefined, error: (_: unknown): void => undefined, cancelled: 0, checks: 0, downloads: 0, installs: 0, closed: 0, left: 0, revived: 0, fits: true, dropped: 0, auto: true, busy: false, seen: [] as UpdateView['phase'][] };
  s.answer.p.catch(() => undefined);
  const updater: Updater = {
    check: () => { s.checks += 1; return s.answer.p.then((version) => ({ version, fits: s.fits })); }, drop: () => { s.dropped += 1; },
    download: (f) => { s.downloads += 1; s.percent = f; return { done: s.file.p, over: s.file.p.catch(() => undefined), cancel: () => { s.cancelled += 1; } }; },
    onReady: (f) => { s.ready = f; }, onError: (f) => { s.error = f; }, install: () => { s.installs += 1; },
  };
  const u = new Updates({
    current: '0.1.0', updater, readOnly: false, auto: async () => s.auto, busy: async () => s.busy, close: async () => { s.closed += 1; }, leaving: () => { s.left += 1; }, revive: () => { s.revived += 1; },
    changed: (v) => { if (s.seen.at(-1) !== v.phase) s.seen.push(v.phase); }, now: () => Date.now(), ...more,
  });
  return { u, s };
}
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
/** Довести до «можно ставить». */
async function ready(x: ReturnType<typeof make>): Promise<void> {
  x.s.answer.ok('0.2.0'); void x.u.check(); await settle();
  x.s.file.ok(); await settle(); x.s.ready();
  expect(x.u.view().phase).toBe('ready');
}
beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

describe('номер версии', () => {
  it('ставим только старший и только вида 1.2.3', () => {
    for (const v of ['0.1.1', '0.2.0', '1.0.0', '0.10.0']) expect([v, newer(v, '0.1.0')]).toEqual([v, true]);
    for (const v of ['0.1.0', '0.0.9', '0.2', 'v0.2.0', '0.2.0-beta.1', '01.2.3', '', '1.2.3/../x', '9999999.0.0', '0.2.0\n']) expect([v, newer(v, '0.1.0')]).toEqual([v, false]);
    expect(newer('0.10.0', '0.9.0')).toBe(true);
  });
});

describe('проверка и загрузка', () => {
  it('нашли, скачали, macOS сверила подпись — можно ставить', async () => {
    const { u, s } = make();
    void u.check(); s.answer.ok('0.2.0'); await settle();
    s.percent(41.7); expect(u.view()).toMatchObject({ phase: 'loading', next: '0.2.0', percent: 41, checkedAt: '2026-12-21T12:00:00.000Z' });
    s.file.ok(); await settle(); expect(u.view().phase).toBe('verifying');
    await u.install(); expect(s.installs).toBe(0);
    s.ready();
    expect(s.seen).toEqual(['checking', 'found', 'loading', 'verifying', 'ready']);
  });
  it('подпись сошлась раньше, чем закончилась загрузка по словам обновлятора', async () => {
    const { u, s } = make();
    void u.check(); s.answer.ok('0.2.0'); await settle();
    s.ready(); s.file.ok(); await settle();
    expect(u.view().phase).toBe('ready');
    await vi.advanceTimersByTimeAsync(VERIFY_WAIT * 2); expect(u.view().phase).toBe('ready');
  });
  it('новой нет, номер младше или испорчен — ничего не качаем', async () => {
    for (const [v, phase] of [['0.1.0', 'current'], ['0.0.9', 'current'], ['latest', 'failed']] as const) {
      const { u, s } = make(); s.answer.ok(v); await u.check();
      expect([v, u.view().phase, u.view().next, s.downloads]).toEqual([v, phase, null, 0]);
    }
  });
  it('обновления выключены: по кнопке проверяем, качаем только после «Скачать»', async () => {
    const { u, s } = make(); s.auto = false; s.answer.ok('0.2.0');
    await u.check(); expect([u.view().phase, s.downloads]).toEqual(['found', 0]);
    void u.download(); await settle(); expect([u.view().phase, s.downloads]).toEqual(['loading', 1]);
  });
  it('две проверки и две загрузки сразу не запускаются', async () => {
    const { u, s } = make(); void u.check(); void u.check(); s.answer.ok('0.2.0'); await settle();
    void u.download(); void u.check(); await settle();
    expect([s.checks, s.downloads]).toEqual([1, 1]);
  });
});

describe('сбои', () => {
  it('ответа нет — говорим через 20 секунд; опоздавший ответ загрузку не начинает', async () => {
    const { u, s } = make(); void u.check();
    await vi.advanceTimersByTimeAsync(CHECK_WAIT); expect(u.view().failed).toEqual({ at: 'check', why: 'offline' });
    s.answer.ok('0.2.0'); await settle(); expect([u.view().phase, s.downloads, s.dropped]).toEqual(['failed', 0, 1]);
  });
  it('загрузка встала — отменяем, а движение срок отодвигает', async () => {
    const { u, s } = make(); void u.check(); s.answer.ok('0.2.0'); await settle();
    await vi.advanceTimersByTimeAsync(STALL - 1); s.percent(10); await vi.advanceTimersByTimeAsync(STALL - 1); expect(u.view().phase).toBe('loading');
    await vi.advanceTimersByTimeAsync(1); expect([u.view().failed, s.cancelled]).toEqual([{ at: 'load', why: 'stuck' }, 1]);
    s.file.no(new Error('cancelled')); await settle(); expect(u.view().failed?.why).toBe('stuck');
  });
  it('подпись не сошлась; повтор после сбоя работает', async () => {
    const { u, s } = make(); void u.check(); s.answer.ok('0.2.0'); await settle(); s.file.ok(); await settle();
    s.error(new Error('Code signature at URL file:///x did not pass validation')); expect(u.view().failed).toEqual({ at: 'install', why: 'signature' });
    void u.check(); await settle(); expect([s.checks, s.downloads]).toEqual([2, 2]);
  });
  it('поздний сбой готового не отменяет, а готовое не перепроверяем', async () => {
    const x = make(); await ready(x); x.s.error(new Error('net::ERR_FAILED')); await x.u.check();
    expect([x.u.view().phase, x.s.checks]).toEqual(['ready', 1]);
  });
  it('новой версии нужна другая macOS: не качаем и говорим почему', async () => {
    const { u, s } = make(); s.fits = false; s.answer.ok('0.2.0'); await u.check();
    expect([u.view().next, u.view().failed, s.downloads]).toEqual(['0.2.0', { at: 'load', why: 'system' }, 0]);
    const same = make(); same.s.fits = false; same.s.answer.ok('0.1.0'); await same.u.check(); expect(same.u.view().phase).toBe('current');
  });
  it('Mac уснул посреди загрузки: срок отсчитываем заново', async () => {
    let slept = 0; const { u, s } = make({ now: () => Date.now() + slept }); void u.check(); s.answer.ok('0.2.0'); await settle();
    slept = 8 * 60 * 60_000; await vi.advanceTimersByTimeAsync(STALL); expect(u.view().phase).toBe('loading');
    await vi.advanceTimersByTimeAsync(STALL); expect(u.view().failed?.why).toBe('stuck');
  });
  it('причины', () => {
    const e = (m: string, code?: string): Error => Object.assign(new Error(m), code ? { code } : {});
    expect([e('net::ERR_INTERNET_DISCONNECTED'), e('sha512 checksum mismatch', 'ERR_CHECKSUM_MISMATCH'), e('no space', 'ENOSPC'), e('404 "https://secret"'), 'строка', null].map(whyOf)).toEqual(['offline', 'broken', 'space', 'other', 'other', 'other']);
  });
});

describe('отмена', () => {
  it('проверку: опоздавший ответ загрузку не начинает, новая проверка работает', async () => {
    const { u, s } = make(); void u.check(); expect(u.view().phase).toBe('checking');
    u.cancel(); expect([u.view().phase, s.dropped]).toEqual(['idle', 1]);
    s.answer.ok('0.2.0'); await settle(); expect([u.view().phase, s.downloads]).toEqual(['idle', 0]);
    await vi.advanceTimersByTimeAsync(CHECK_WAIT); expect(u.view().failed).toBeNull();
    void u.check(); await settle(); expect([u.view().phase, s.checks, s.downloads]).toEqual(['loading', 2, 1]);
  });
  it('повторную проверку: возвращаемся к тому, что было, и неподходящее скачать не предлагаем', async () => {
    const { u, s } = make(); s.fits = false; s.answer.ok('0.2.0'); await u.check(); const was = u.view(); expect(was.failed?.why).toBe('system');
    s.answer = later<string>(); void u.check(); u.cancel(); expect(u.view()).toEqual(was); await u.download(); expect(s.downloads).toBe(0);
  });
  it('загрузку: обрываем её саму, её конец — не ошибка, а сроки больше не тикают', async () => {
    const { u, s } = make(); void u.check(); s.answer.ok('0.2.0'); await settle(); s.percent(40);
    u.cancel(); expect([u.view(), s.cancelled]).toMatchObject([{ phase: 'found', next: '0.2.0', percent: 0, failed: null }, 1]);
    s.percent(41); s.error(new Error('cancelled')); s.file.no(new Error('cancelled')); await vi.advanceTimersByTimeAsync(STALL * 2);
    expect(u.view()).toMatchObject({ phase: 'found', percent: 0, failed: null });
  });
  it('сверку подписи: обрываем, но если macOS уже забрала файл — честно «готово»', async () => {
    const { u, s } = make(); void u.check(); s.answer.ok('0.2.0'); await settle(); s.file.ok(); await settle(); expect(u.view().phase).toBe('verifying');
    u.cancel(); expect([u.view().phase, s.cancelled]).toEqual(['found', 1]);
    await vi.advanceTimersByTimeAsync(VERIFY_WAIT * 2); expect(u.view().phase).toBe('found');
    s.ready(); expect(u.view().phase).toBe('ready');
  });
  it('от версии отказались: сами её больше не качаем, следующую — да, эту — по кнопке', async () => {
    const { u, s } = make(); void u.check(); s.answer.ok('0.2.0'); await settle(); u.cancel(); s.file.no(new Error('cancelled')); await settle();
    await u.check(); expect([u.view().phase, s.downloads]).toEqual(['found', 1]);
    s.file = later<void>(); void u.download(); await settle(); expect([u.view().phase, s.downloads]).toEqual(['loading', 2]);
    u.cancel(); s.file.no(new Error('cancelled')); await settle(); s.answer = later<string>(); s.answer.ok('0.3.0'); s.file = later<void>(); void u.check(); await settle(); expect([u.view().next, s.downloads]).toEqual(['0.3.0', 3]);
  });
  it('новая загрузка ждёт, пока уберётся отменённая, но не дольше срока; отменить можно и это ожидание', async () => {
    const { u, s } = make(); void u.check(); s.answer.ok('0.2.0'); await settle(); u.cancel();
    void u.download(); await settle(); expect([u.view().phase, s.downloads]).toEqual(['loading', 1]);
    u.cancel(); await vi.advanceTimersByTimeAsync(LEAVE_WAIT); expect([u.view().phase, s.downloads]).toEqual(['found', 1]);
    void u.download(); await vi.advanceTimersByTimeAsync(LEAVE_WAIT); expect([u.view().phase, s.downloads]).toEqual(['loading', 2]);
    // Старая кончилась поздно: новой это не касается.
    s.percent(5); expect(u.view().percent).toBe(5);
  });
  it('готовое, установка и покой отмены не замечают', async () => {
    const x = make(); x.u.cancel(); expect(x.u.view().phase).toBe('idle'); await ready(x); x.u.cancel(); expect(x.u.view().phase).toBe('ready');
    await x.u.install(); x.u.cancel(); expect([x.u.view().phase, x.s.cancelled]).toEqual(['installing', 0]);
  });
});

describe('установка', () => {
  it('сначала записываем данные, потом ставим', async () => {
    const order: string[] = []; const x = make({ close: async () => { await Promise.resolve(); order.push('close'); } });
    await ready(x); const { installs } = x.s; await x.u.install(); order.push('install');
    expect([installs, x.s.installs, order]).toEqual([0, 1, ['close', 'install']]);
    await x.u.install(); expect(x.s.installs).toBe(1);
    const twice = make(); await ready(twice); await Promise.all([twice.u.install(), twice.u.install()]); expect([twice.s.closed, twice.s.installs]).toEqual([1, 1]);
  });
  it('пока идёт работа, не ставим, даже если попросить напрямую', async () => {
    const x = make(); await ready(x); x.s.busy = true; await x.u.install();
    expect([x.u.view().phase, x.s.closed, x.s.installs]).toEqual(['ready', 0, 0]);
  });
  it('не вышло — возвращаем сценарии и окно: по ошибке, по сроку, при сбое закрытия', async () => {
    const a = make(); await ready(a); await a.u.install(); a.s.error(new Error('did not pass validation'));
    expect([a.u.view().failed, a.s.revived]).toEqual([{ at: 'install', why: 'signature' }, 1]);
    const b = make(); await ready(b); await b.u.install(); await vi.advanceTimersByTimeAsync(INSTALL_WAIT); expect([b.u.view().failed?.why, b.s.revived]).toEqual(['stuck', 1]);
    // Ошибка пришла, пока данные ещё пишутся: закрываться уже не будем.
    const gate = later<void>(); const d = make({ close: () => gate.p }); await ready(d); const going = d.u.install(); await settle(); d.s.error(new Error('x')); gate.ok(); await going; expect([d.s.revived, d.s.left, d.s.installs]).toEqual([1, 0, 0]);
    const c = make({ close: () => Promise.reject(new Error('x')) }); await ready(c); await c.u.install(); expect([c.u.view().phase, c.s.installs, c.s.revived]).toEqual(['failed', 0, 1]);
  });
});

describe('расписание', () => {
  it('первый раз через полминуты, потом раз в четыре часа', async () => {
    const { u, s } = make(); s.answer.ok('0.1.0'); u.start(); u.start();
    await vi.advanceTimersByTimeAsync(FIRST - 1); expect(s.checks).toBe(0);
    await vi.advanceTimersByTimeAsync(1); expect(s.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(EVERY - TICK); expect(s.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(TICK * 2); expect(s.checks).toBe(2);
    u.stop(); await vi.advanceTimersByTimeAsync(EVERY * 2); expect(s.checks).toBe(2);
  });
  it('нет сети: повторяем через десять минут, но не больше трёх раз подряд', async () => {
    const { u, s } = make(); s.answer.no(new Error('net::ERR_INTERNET_DISCONNECTED')); u.start();
    await vi.advanceTimersByTimeAsync(FIRST); expect(s.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(TICK); expect(s.checks).toBe(2);
    await vi.advanceTimersByTimeAsync(TICK * 5); expect(s.checks).toBe(4); u.stop();
  });
  it('выключено или первый запуск не пройден — молчим, разрешили — проверяем на следующем шаге', async () => {
    const { u, s } = make(); s.auto = false; s.answer.ok('0.1.0'); u.start();
    await vi.advanceTimersByTimeAsync(EVERY); expect(s.checks).toBe(0);
    s.auto = true; await vi.advanceTimersByTimeAsync(TICK); expect(s.checks).toBe(1); u.stop();
  });
  it('сборка из исходников и программа из образа не проверяют ничего', async () => {
    for (const [more, phase] of [[{ updater: null }, 'source'], [{ readOnly: true }, 'place']] as const) {
      const { u, s } = make(more); u.start(); await u.check(); await vi.advanceTimersByTimeAsync(EVERY); expect([u.view().phase, s.checks]).toEqual([phase, 0]);
    }
  });
});

describe('electron-updater', () => {
  const lib = (): never => Object.assign(new EventEmitter(), { requestHeaders: null, checkForUpdates: async () => ({ isUpdateAvailable: false, updateInfo: { version: '0.2.0' } }), downloadUpdate: async () => [], quitAndInstall: () => undefined }) as never;
  it('настроен безопасно: качаем сами, назад не ставим, номер установки у всех один', async () => {
    const l = lib(); const native = new EventEmitter(); const u = createUpdater(l, native, () => ({ cancel: () => undefined }));
    expect(l).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: true, allowDowngrade: false, allowPrerelease: false, disableDifferentialDownload: true, requestHeaders: { 'x-user-staging-id': SAME_ID } });
    expect(await u.check()).toEqual({ version: '0.2.0', fits: false });
    // Файл на диске раньше, чем его заберёт macOS: ждать второго незачем.
    Object.assign(l, { downloadUpdate: () => new Promise(() => undefined) }); const { done } = u.download(() => undefined); (l as EventEmitter).emit('update-downloaded'); await done;
    let ok = 0; u.onReady(() => { ok += 1; });
    (l as EventEmitter).emit('update-downloaded'); expect(ok).toBe(0);
    native.emit('update-downloaded'); expect(ok).toBe(1);
  });
  it('отмена обрывает и загрузку, и местный сервер, с которого файл забирает macOS', async () => {
    const l = lib(); const did: string[] = []; const f = later<string[]>();
    // Запрос проверки к загрузке не относится, а `close` приходит раньше ответа и обрыву не мешает.
    const web = { createRequest: (x: string) => Object.assign(new EventEmitter(), { abort: () => did.push(x) }) };
    Object.assign(l, { httpExecutor: web, downloadUpdate: () => { web.createRequest('abort').emit('close'); return f.p; }, server: { close: () => did.push('close'), closeAllConnections: () => did.push('drop') } });
    const u = createUpdater(l, new EventEmitter(), () => ({ cancel: () => did.push('token') })); web.createRequest('check'); const job = u.download(() => undefined); job.cancel();
    expect(did).toEqual(['token', 'abort', 'close', 'drop']); f.no(new Error('cancelled')); await expect(job.done).rejects.toThrow('cancelled'); await job.over;
    // Поля обновлятора закрытые: переименуют — отмена молча перестанет работать.
    expect(readFileSync('node_modules/electron-updater/out/AppUpdater.js', 'utf8')).toContain('this.httpExecutor = new electronHttpExecutor_1.ElectronHttpExecutor(');
    expect(readFileSync('node_modules/builder-util-runtime/out/httpExecutor.js', 'utf8')).toMatch(/doDownload\(requestOptions, options, redirectCount\) \{\s*const request = this\.createRequest\(/);
    expect(readFileSync('node_modules/electron-updater/out/MacUpdater.js', 'utf8')).toMatch(/this\.server = \(0, http_1\.createServer\)\(\)/);
  });
  it('наш номер установки перебивает собственный', () => {
    const code = readFileSync('node_modules/electron-updater/out/AppUpdater.js', 'utf8');
    expect(code).toContain('client.setRequestHeaders(this.computeFinalHeaders({ "x-user-staging-id": stagingUserId }))');
    expect(code).toMatch(/computeFinalHeaders\(headers\) \{\s*if \(this\.requestHeaders != null\) \{\s*Object\.assign\(headers, this\.requestHeaders\)/);
  });
  it('имя программы задаёт папку данных: менять его нельзя', () => {
    const p = JSON.parse(readFileSync('package.json', 'utf8')) as { productName: string; build: { appId: string; productName: string; publish?: unknown } };
    expect([p.productName, p.build.productName, p.build.appId]).toEqual(['ProductRPG', 'ProductRPG', 'app.productrpg.desktop']);
  });
});
