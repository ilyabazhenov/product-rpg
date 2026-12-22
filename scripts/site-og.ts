/** Картинки для ссылок, иконки и снимок приложения для сайта в site/assets. Нужны Google Chrome и ImageMagick: npx vite-node scripts/site-og.ts */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { draw, TRUTH, VIEW } from '../site/look.ts';
import { en } from '../site/text/en.ts';
import { ru } from '../site/text/ru.ts';

const font = (f: string): string => `data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/golos-text/files/golos-text-${f}-wght-normal.woff2`).toString('base64')}`;
const mark = readFileSync('docs/brand/logos/mark-mono-small.svg', 'utf8').replace(/width="1024" height="1024"/, 'width="52" height="52"');
const icon = readFileSync('docs/brand/logos/icon-small.svg', 'utf8').replace(/width="1024" height="1024"/, 'width="180" height="180"');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const t of [ru, en]) {
  await page.setContent(`<style>@font-face{font-family:G;font-weight:400 900;src:url(${font('latin')})}@font-face{font-family:G;font-weight:400 900;src:url(${font('cyrillic')});unicode-range:U+0400-04FF}
*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;position:relative;overflow:hidden;font-family:G;color:#1b1c1e;background:linear-gradient(#f0ab3c 0 530px,#dc9628 530px)}
h1{position:absolute;left:64px;top:150px;font-size:98px;line-height:.94;letter-spacing:-.045em;font-weight:800;width:640px}
.k{position:absolute;right:36px;bottom:64px;width:490px}.l{position:absolute;left:64px;top:52px;display:flex;gap:14px;align-items:center;font-size:36px;font-weight:500;letter-spacing:-.02em}b{font-weight:800}</style>
<div class="l">${mark}<span>Product<b>RPG</b></span></div><h1><span style="display:block;text-wrap:balance">${t.hero.left}</span>${t.hero.right}</h1><svg class="k" viewBox="${VIEW}" overflow="visible">${draw(TRUTH, 'og')}</svg>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `site/assets/og-${t.lang}.png` });
}
await page.setViewportSize({ width: 180, height: 180 });
await page.setContent(`<style>body{margin:0;background:#f0ab3c}</style>${icon}`);
await page.screenshot({ path: 'site/assets/touch.png' });
await browser.close();
execFileSync('magick', ['site/assets/touch.png', '-define', 'icon:auto-resize=32,16', 'site/assets/favicon.ico']);
/** Снимок приложения: целиком и, для телефона, только герой с подписями. */
const SHOT = 'docs/images/hero.png';
execFileSync('magick', [SHOT, '-resize', '2000x', '-define', 'webp:method=6', '-quality', '82', 'site/assets/app.webp']);
execFileSync('magick', [SHOT, '-crop', '860x720+192+920', '+repage', '-define', 'webp:method=6', '-quality', '84', 'site/assets/app-phone.webp']);
/** По этому отпечатку тест узнаёт, что снимок в docs обновили, а сайт — нет. */
writeFileSync('site/assets/app.json', `${JSON.stringify({ from: createHash('sha256').update(readFileSync(SHOT)).digest('hex').slice(0, 16) })}\n`);
