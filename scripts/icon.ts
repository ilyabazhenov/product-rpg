/**
 * Все иконки из двух рисунков в docs/brand/logos: icon.svg и icon-small.svg для 16–24 пикселей.
 * Нужны Xcode 26, Google Chrome и ImageMagick: npx vite-node scripts/icon.ts
 * Сборке приложения Xcode не нужен: она берёт готовые файлы из build.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const LOGOS = 'docs/brand/logos';
const GOLD = '#f0ab3c';
/** Поля вокруг плитки, доля стороны: 100 из 1024, как просит macOS. В самом мелком размере поле меньше: там дорог каждый пиксель. */
const FIELD = 100 / 1024;
const SMALL_FIELD = 1 / 16;

const drawing = (name: string): string => readFileSync(`${LOGOS}/${name}.svg`, 'utf8');
const big = drawing('icon');
const small = drawing('icon-small');

/**
 * Слои для macOS 26: плитку, блеск, тени и тёмный вид система рисует сама. Лупа отдельно от морды, поэтому выпуклая.
 * Имя Icon стоит и в package.json, в CFBundleIconName. Системы старше берут icon.icns.
 */
function layered(dir: string): void {
  const loupe = /<g id="loupe">.*?<\/g>/s.exec(big)![0];
  const [open] = /^<svg[^>]*>/.exec(big)!;
  const [place] = /<g transform=[^>]*>/.exec(big)!;
  mkdirSync(join(dir, 'Assets'), { recursive: true });
  writeFileSync(join(dir, 'Assets/loupe.svg'), `${open}${place}${loupe}</g></svg>`);
  writeFileSync(join(dir, 'Assets/head.svg'), big.replace(/<rect[^>]*>/, '').replace(loupe, ''));
  const group = (name: string): object => ({ layers: [{ name, 'image-name': `${name}.svg`, glass: true }], shadow: { kind: 'neutral', opacity: 0.5 }, translucency: { enabled: false, value: 0.5 }, specular: true });
  const [red, green, blue] = [1, 3, 5].map((i) => (parseInt(GOLD.slice(i, i + 2), 16) / 255).toFixed(5));
  writeFileSync(join(dir, 'icon.json'), JSON.stringify({ fill: { 'automatic-gradient': `srgb:${red},${green},${blue},1.00000` }, groups: ['loupe', 'head'].map(group), 'supported-platforms': { squares: ['macOS'] } }));
}

const browser = await chromium.launch({ channel: 'chrome' });
const temp = mkdtempSync(join(tmpdir(), 'productrpg-icon-'));
try {
  const page = await browser.newPage();
  const shot = async (path: string, svg: string, side: number, field = 0, background = 'transparent'): Promise<void> => {
    /** Целые пиксели: иначе край плитки мутный. */
    const edge = Math.round(side * field);
    const tile = side - 2 * edge;
    await page.setViewportSize({ width: side, height: side });
    await page.setContent(`<style>body{margin:0;background:${background}}svg{position:absolute;left:${edge}px;top:${edge}px;width:${tile}px;height:${tile}px}</style>${svg}`);
    await page.screenshot({ path, omitBackground: true });
  };

  const set = join(temp, 'icon.iconset');
  mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      await shot(join(set, name), size === 16 ? small : big, size * scale, size === 16 ? SMALL_FIELD : FIELD);
    }
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(temp, 'icon.icns')]);

  layered(join(temp, 'Icon.icon'));
  const catalog = join(temp, 'catalog');
  mkdirSync(catalog);
  execFileSync('xcrun', ['actool', join(temp, 'Icon.icon'), '--compile', catalog, '--app-icon', 'Icon', '--output-partial-info-plist', join(temp, 'icon.plist'), '--platform', 'macosx', '--target-device', 'mac', '--minimum-deployment-target', '13.0', '--errors', '--warnings', '--output-format', 'human-readable-text'], { stdio: 'inherit' });

  await shot(join(temp, 'icon-1024.png'), big, 1024, FIELD);
  await shot(join(temp, 'touch.png'), big, 180, 0, GOLD);
  for (const side of [16, 32]) await shot(join(temp, `tab-${side}.png`), small, side);
  execFileSync('magick', [join(temp, 'tab-32.png'), join(temp, 'tab-16.png'), join(temp, 'favicon.ico')]);

  /** Копируем, только когда готово всё: сбой не оставит половину набора. */
  for (const [from, to] of [
    ['catalog/Assets.car', 'build/Assets.car'],
    ['icon.icns', 'build/icon.icns'],
    ['icon-1024.png', `${LOGOS}/icon-1024.png`],
    ['touch.png', 'site/assets/touch.png'],
    ['favicon.ico', 'site/assets/favicon.ico'],
  ] as const) copyFileSync(join(temp, from), to);
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
