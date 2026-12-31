/**
 * Все иконки из двух рисунков в docs/brand/logos: icon.svg с полями и тенью, как просит macOS, и icon-small.svg для мелких размеров.
 * Нужны Google Chrome и ImageMagick: npx vite-node scripts/icon.ts
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const LOGOS = 'docs/brand/logos';

/** Замена, которая не проходит молча: поменяли рисунок — скрипт скажет, а не соберёт иконку с полями или без углов. */
function swap(svg: string, from: string | RegExp, to: string): string {
  const next = svg.replace(from, to);
  if (next === svg) throw new Error(`В icon.svg не нашлось: ${String(from)}`);
  return next;
}
const big = readFileSync(`${LOGOS}/icon.svg`, 'utf8');
const small = readFileSync(`${LOGOS}/icon-small.svg`, 'utf8');
/** Плитка без полей: в окне рядом с именем поля сделали бы её мельче. Тень вместе с полями срезало бы по краю, поэтому она без тени. */
const tight = swap(swap(big, 'viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"'), ' filter="url(#plateShadow)"', '');
/** Для телефона плитка квадратная и без обводки: углы он скругляет сам, и линия осталась бы только на прямых сторонах. */
const square = swap(swap(tight, /(<path id="plate" d=")[^"]+/, '$1M100 100H924V924H100Z'), /<use href="#plate" fill="none"[^>]*>/, '');

const browser = await chromium.launch({ channel: 'chrome' });
const temp = mkdtempSync(join(tmpdir(), 'productrpg-icon-'));
try {
  const page = await browser.newPage();
  const shot = async (path: string, svg: string, side: number): Promise<void> => {
    await page.setViewportSize({ width: side, height: side });
    await page.setContent(`<style>body{margin:0}svg{display:block;width:${side}px;height:${side}px}</style>${svg}`);
    await page.screenshot({ path, omitBackground: true });
  };

  /** Мельче 64 пикселей не кладём: macOS 26 не узнаёт в такой плитке свою форму и сажает иконку в серую рамку. Без них она уменьшает большой рисунок сама. */
  const set = join(temp, 'icon.iconset');
  mkdirSync(set);
  for (const [size, scale] of [[32, 2], [128, 1], [128, 2], [256, 1], [256, 2], [512, 1], [512, 2]] as const) {
    await shot(join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), big, size * scale);
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(temp, 'icon.icns')]);

  await shot(join(temp, 'icon-1024.png'), big, 1024);
  await shot(join(temp, 'touch.png'), square, 180);
  for (const side of [16, 32]) await shot(join(temp, `tab-${side}.png`), small, side);
  execFileSync('magick', [join(temp, 'tab-32.png'), join(temp, 'tab-16.png'), join(temp, 'favicon.ico')]);
  writeFileSync(join(temp, 'window.svg'), tight);

  /** Копируем, только когда готово всё: сбой не оставит половину набора. */
  for (const [from, to] of [
    ['icon.icns', 'build/icon.icns'],
    ['icon-1024.png', `${LOGOS}/icon-1024.png`],
    ['window.svg', 'src/ui/brand/icon.svg'],
    ['touch.png', 'site/assets/touch.png'],
    ['favicon.ico', 'site/assets/favicon.ico'],
  ] as const) copyFileSync(join(temp, from), to);
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
