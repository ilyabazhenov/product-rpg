import type { UpdateView } from '../contract/state.ts';

/** Через сколько после запуска проверяем в первый раз. */
export const FIRST = 30_000;
/** Как часто смотрим, не пора ли. После обрыва связи это и срок повтора: проснувшийся Mac сеть находит не сразу. */
export const TICK = 10 * 60_000;
export const EVERY = 4 * 60 * 60_000;
/** Сколько раз подряд повторяем быстро: на плохой сети не качаем одно и то же весь день. */
export const QUICK = 3;
/** Своего срока у проверки нет: без сети она молчит до четырёх минут. */
export const CHECK_WAIT = 20_000;
/** Сколько ждём, пока загрузка снова сдвинется. */
export const STALL = 60_000;
/** Сколько macOS может распаковывать и сверять скачанное. */
export const VERIFY_WAIT = 5 * 60_000;
/** Программа должна закрыться сразу. Не закрылась — установка не удалась. */
export const INSTALL_WAIT = 30_000;

/** Сколько новая загрузка ждёт, пока уберётся отменённая. */
export const LEAVE_WAIT = 5_000;

export interface Download { done: Promise<void>; over: Promise<unknown>; cancel: () => void }

/** Что нужно от обновлятора. Настоящий — в `updater.ts`. */
export interface Updater {
  /** Номер версии из ленты. */
  check(): Promise<{ version: string; /** Подходит ли она этой macOS. */ fits: boolean }>;
  /** Забыть зависшую проверку: иначе следующая вернула бы её же. */
  drop(): void;
  /** Скачать найденное. `done` — файл на диске, подпись после этого сверяет macOS; `over` — обновлятор закончил совсем, и после отмены тоже. */
  download(onPercent: (n: number) => void): Download;
  /** macOS сверила подпись: можно ставить. */
  onReady(f: () => void): void;
  onError(f: (e: unknown) => void): void;
  /** Закрыть программу, поставить и открыть заново. */
  install(): void;
}

export interface UpdatesDeps {
  current: string;
  /** `null` — сборка не из выпуска: обновляться ей неоткуда. */
  updater: Updater | null;
  /** Программа открыта с диска, куда нельзя писать: из образа или временной папки macOS. */
  readOnly: boolean;
  /** Можно ли проверять самим: переключатель включён и первый запуск пройден. */
  auto: () => Promise<boolean>;
  /** Идёт оценка, испытание или загрузка. */
  busy: () => Promise<boolean>;
  /** Записать данные и остановить сценарии. */
  close: () => Promise<void>;
  /** Данные записаны, дальше программа закрывается сама. */
  leaving: () => void;
  /** Установка не удалась: вернуть сценарии и окно. */
  revive: () => void;
  changed: (v: UpdateView) => void;
  now?: () => number;
  /** Вместо `CHECK_WAIT` — только для проверок. */
  checkWait?: number;
}

const PART = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
/** Номер из ленты чужой: берём только вида 1.2.3 и только старше нашего. */
export function newer(next: string, current: string): boolean {
  const [a, b] = [PART.exec(next), PART.exec(current)];
  if (!a || !b) return false;
  for (const i of [1, 2, 3]) if (a[i] !== b[i]) return Number(a[i]) > Number(b[i]);
  return false;
}
export const isVersion = (v: unknown): v is string => typeof v === 'string' && PART.test(v);

class Late extends Error {}
class Stuck extends Error {}
class Unfit extends Error {}

/** Причина для окна. Чужой текст ошибки туда не идёт. */
export function whyOf(e: unknown): NonNullable<UpdateView['failed']>['why'] {
  if (e instanceof Stuck) return 'stuck';
  if (e instanceof Late) return 'offline';
  if (e instanceof Unfit) return 'system';
  const code = String((e as { code?: unknown } | null)?.code ?? '');
  const text = `${code} ${e instanceof Error ? e.message : String(e)}`;
  if (/code signature|code requirement|did not pass validation/i.test(text)) return 'signature';
  if (/CHECKSUM|sha512|sha256/i.test(text)) return 'broken';
  if (/net::ERR_|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EPIPE|socket hang up|fetch failed/i.test(text)) return 'offline';
  if (/ENOSPC/.test(text)) return 'space';
  return 'other';
}

/** Ждать не дольше срока. Опоздавший отказ не остаётся необработанным. */
function within<T>(job: Promise<T>, ms: number): Promise<T> {
  job.catch(() => undefined);
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Late()), ms);
    job.then((v) => { clearTimeout(t); ok(v); }, (e: unknown) => { clearTimeout(t); no(e instanceof Error ? e : new Error(String(e))); });
  });
}

/** Обновление программы: проверить, скачать, дождаться подписи, поставить. От сценариев не зависит: сломанную версию чинит только оно. */
export class Updates {
  private v: UpdateView;
  private timer: NodeJS.Timeout | null = null;
  private wait: NodeJS.Timeout | null = null;
  private tried: number | null = null;
  private quick = 0;
  /** Номер последней проверки: ответ отменённой новой не достаётся. */
  private asked = 0;
  /** Что было до проверки: отменили — возвращаемся туда же. */
  private before: Pick<UpdateView, 'phase' | 'failed'> = { phase: 'idle', failed: null };
  private job: Download | null = null;
  /** Версия, от загрузки которой отказались: сами её больше не качаем, пока открыта программа. */
  private declined: string | null = null;
  private readonly d: UpdatesDeps;

  constructor(d: UpdatesDeps) {
    this.d = d;
    this.v = { version: d.current, phase: !d.updater ? 'source' : d.readOnly ? 'place' : 'idle', next: null, percent: 0, checkedAt: null, failed: null };
    d.updater?.onReady(() => { if (this.in('installing') || !this.v.next) return; this.stopWait(); this.move({ phase: 'ready', failed: null }); });
    // Готовое остаётся готовым: поздний сбой его не отменяет.
    d.updater?.onError((e) => { if (this.in('loading', 'verifying', 'installing')) this.fail(e); });
  }

  view(): UpdateView { return this.v; }

  /** Проверять самим, пока программа открыта. */
  start(): void {
    if (this.in('source', 'place') || this.timer) return;
    this.timer = setTimeout(() => { void this.tick(); this.timer = setInterval(() => void this.tick(), TICK); this.timer.unref(); }, FIRST);
    this.timer.unref();
  }
  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; this.stopWait(); }

  private in(...phases: UpdateView['phase'][]): boolean { return phases.includes(this.v.phase); }
  private get resting(): boolean { return this.in('idle', 'current', 'found', 'failed'); }
  private get now(): number { return (this.d.now ?? Date.now)(); }

  private async tick(): Promise<void> {
    const why = this.v.failed?.why;
    const again = (why === 'offline' || why === 'stuck') && this.quick < QUICK;
    if (!this.resting || (!again && this.tried !== null && this.now - this.tried < EVERY)) return;
    this.quick = again ? this.quick + 1 : 0;
    if (await this.d.auto().catch(() => false)) await this.check();
  }

  /** Проверка по расписанию и по кнопке — одна и та же. Скачиваем сразу, только если обновления включены. */
  async check(): Promise<void> {
    if (!this.d.updater || !this.resting) return;
    this.tried = this.now;
    this.before = { phase: this.v.phase, failed: this.v.failed };
    this.move({ phase: 'checking', failed: null });
    const mine = this.asked += 1;
    let found: Awaited<ReturnType<Updater['check']>>;
    try { found = await within(this.d.updater.check(), this.d.checkWait ?? CHECK_WAIT); } catch (e) {
      if (mine !== this.asked) return;
      if (e instanceof Late) this.d.updater.drop();
      if (this.in('checking')) this.fail(e);
      return;
    }
    // Пока спрашивали, могли отменить или дозрело скачанное раньше.
    if (mine !== this.asked || !this.in('checking')) return;
    const next = found.version;
    if (!isVersion(next)) { this.fail(new Error('номер версии')); return; }
    const checkedAt = new Date(this.now).toISOString();
    if (!newer(next, this.d.current)) { this.move({ phase: 'current', next: null, checkedAt }); return; }
    this.move({ phase: 'found', next, checkedAt });
    if (!found.fits) { this.fail(new Unfit()); return; }
    if (next !== this.declined && await this.d.auto().catch(() => false)) await this.download();
  }

  async download(): Promise<void> {
    if (!this.d.updater || !this.in('found')) return;
    this.declined = null;
    this.move({ phase: 'loading', percent: 0, failed: null });
    // Пока отменённая загрузка не убралась, обновлятор вернул бы её же.
    const old = this.job;
    const mine = this.asked += 1;
    if (old) await within(old.over, LEAVE_WAIT).catch(() => undefined);
    if (mine !== this.asked || !this.in('loading')) return;
    const alive = (): void => this.waitFor(STALL, () => { this.fail(new Stuck()); job.cancel(); });
    // Ход приходит чаще, чем меняется целый процент.
    const job = this.d.updater.download((n) => {
      if (!this.in('loading')) return;
      alive();
      const percent = Math.max(0, Math.min(100, Math.floor(n)));
      if (percent !== this.v.percent) this.move({ percent });
    });
    this.job = job;
    alive();
    try { await job.done; } catch (e) { if (this.job === job && this.in('loading', 'verifying')) this.fail(e); return; }
    // Подпись могла сойтись раньше, чем пришёл этот ответ.
    if (this.job !== job || !this.in('loading')) return;
    this.move({ phase: 'verifying' });
    this.waitFor(VERIFY_WAIT, () => this.fail(new Stuck()));
  }

  /** Прервать проверку или загрузку. Если macOS уже забрала файл, остановить её нельзя: тогда честно скажем, что версия готова. */
  cancel(): void {
    if (this.in('checking')) {
      this.asked += 1;
      this.d.updater?.drop();
      this.move(this.before);
    } else if (this.in('loading', 'verifying')) {
      this.asked += 1;
      this.stopWait();
      this.declined = this.v.next;
      // Сначала фаза: сбой, которым отмена закончится, ошибкой уже не считается.
      this.move({ phase: 'found', percent: 0 });
      this.job?.cancel();
    }
  }

  /** Поставить готовое сейчас. Занятость проверяем здесь, а не только в окне. */
  async install(): Promise<void> {
    if (!this.d.updater || !this.in('ready') || await this.d.busy() || !this.in('ready')) return;
    this.move({ phase: 'installing' });
    try {
      await this.d.close();
      if (!this.in('installing')) return;
      this.d.leaving();
      this.waitFor(INSTALL_WAIT, () => this.fail(new Stuck()));
      this.d.updater.install();
    } catch (e) { this.fail(e); }
  }

  private fail(e: unknown): void {
    this.stopWait();
    const at = this.in('checking') ? 'check' : this.in('found', 'loading') ? 'load' : 'install';
    const installing = this.in('installing');
    const why = whyOf(e);
    // Чужой текст ошибки бывает с адресами и путями: в журнал идёт только код.
    console.error('Обновление не вышло:', at, why, (e as { code?: unknown } | null)?.code ?? '');
    this.move({ phase: 'failed', failed: { at, why } });
    if (installing) this.d.revive();
  }
  private move(p: Partial<UpdateView>): void { this.v = { ...this.v, ...p }; this.d.changed(this.v); }
  /** Срок, проспанный вместе с Mac, не в счёт: отсчитываем его заново. */
  private waitFor(ms: number, late: () => void): void {
    this.stopWait();
    const began = this.now;
    this.wait = setTimeout(() => { if (this.now - began > ms * 1.5) this.waitFor(ms, late); else late(); }, ms);
    this.wait.unref();
  }
  private stopWait(): void { if (this.wait) clearTimeout(this.wait); this.wait = null; }
}
