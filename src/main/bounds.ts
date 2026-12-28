import { join } from 'node:path';
import type { BrowserWindow, Rectangle } from 'electron';
import { readJson, writeSafely } from '../platform/files.ts';

export const SMALLEST = { width: 900, height: 600 };
/** С этой ширины у героя есть подписи к снаряжению: в первом окне они видны. */
export const USUAL = { width: 1280, height: 820 };
/** Столько от верха окна должно остаться на экране, чтобы за него можно было взяться. */
const GRIP = { width: 120, height: 48 };

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 100_000;
const overlap = (a: number, aSize: number, b: number, bSize: number): number => Math.min(a + aSize, b + bSize) - Math.max(a, b);

/** Где открыть окно. Экран могли отключить или сменить: размер ужимаем до него, а место, которого больше нет, забываем. */
export function placeOf(saved: unknown, screens: readonly Rectangle[]): Partial<Rectangle> & { width: number; height: number } {
  if (typeof saved !== 'object' || saved === null) return USUAL;
  const { x, y, width, height } = saved as Partial<Record<keyof Rectangle, unknown>>;
  if (!whole(width) || !whole(height) || width < SMALLEST.width || height < SMALLEST.height) return USUAL;
  const home = whole(x) && whole(y) ? screens.find((s) => overlap(x, width, s.x, s.width) >= GRIP.width && y >= s.y && y + GRIP.height <= s.y + s.height) : undefined;
  const fit = home ?? screens[0];
  const size = fit ? { width: Math.max(SMALLEST.width, Math.min(width, fit.width)), height: Math.max(SMALLEST.height, Math.min(height, fit.height)) } : { width, height };
  return home ? { x: x as number, y: y as number, ...size } : size;
}

const fileIn = (dataDir: string): string => join(dataDir, 'window.json');
export const savedPlace = (dataDir: string): Promise<unknown> => readJson(fileIn(dataDir));

/** Запоминаем рамку, какой её видит человек. «Во весь экран» и свёрнутое не в счёт: останется прежняя. Не записалось — не беда: откроется в прежнем. */
export function rememberPlace(w: BrowserWindow, dataDir: string, changed: (place: Rectangle) => void): void {
  let timer: NodeJS.Timeout | undefined;
  const save = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (w.isDestroyed() || w.isFullScreen() || w.isMinimized()) return;
    // Не `getNormalBounds`: на Mac он не знает о размере, который поменяли мышью.
    const place = w.getBounds();
    changed(place);
    void writeSafely(fileIn(dataDir), JSON.stringify(place)).catch(() => undefined);
  };
  const later = (): void => { clearTimeout(timer); timer = setTimeout(save, 400); };
  w.on('resize', later);
  w.on('move', later);
  w.on('close', () => { if (timer) save(); });
  w.on('closed', () => clearTimeout(timer));
}
