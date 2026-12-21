/** Картинки для README в docs/images. Нужны Google Chrome и ImageMagick: npm run readme:art */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { LANGS, type Lang } from '../site/config.ts';
import { banner, CSS, PHONE, pictures, print, social, WIDE } from './readme-look.ts';

const NOTE = 'docs/images/art.json';
const LIMIT = 200_000;
const SMALLEST = 12;
const font = (f: string): string => `data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/golos-text/files/golos-text-${f}-wght-normal.woff2`).toString('base64')}`;
const LATIN = `@font-face{font-family:G;font-weight:400 900;src:url(${font('latin')})}`;
const FONTS: Record<Lang, string> = { en: LATIN, ru: `${LATIN}@font-face{font-family:G;font-weight:400 900;src:url(${font('cyrillic')});unicode-range:U+0400-04FF}` };
const bad: string[] = [];

/** Мелкий текст и текст, вылезший за свой блок, на картинке уже не поправить: ловим до снимка. */
async function inspect(page: Page, name: string, canvas: number): Promise<void> {
  const k = (canvas === PHONE.canvas ? PHONE : WIDE).shown / canvas;
  const found = await page.evaluate(({ width, scale, smallest }) => {
    const out: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const text = walk.currentNode.textContent!.trim();
      const box = walk.currentNode.parentElement!;
      if (!text || box.closest('style')) continue;
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      const r = range.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(box).fontSize) * scale;
      if (size < smallest) out.push(`мелко (${size.toFixed(1)}): ${text}`);
      if (r.left < 8 || r.right > width - 8) out.push(`за краем: ${text}`);
    }
    return out;
  }, { width: canvas, scale: k, smallest: SMALLEST });
  bad.push(...found.map((f) => `${name}: ${f}`));
}

function squeeze(file: string): void {
  execFileSync('magick', [file, '-strip', '+dither', '-colors', '256', file]);
}

// Без записки тест не пропустит картинки, если рисование сорвётся или найдёт брак.
rmSync(NOTE, { force: true });
const browser = await chromium.launch({ channel: 'chrome' });
await Promise.all(LANGS.map(async (lang) => {
  const dir = `docs/images/${lang}`;
  mkdirSync(dir, { recursive: true });
  for (const { canvas } of [WIDE, PHONE]) {
    const phone = canvas === PHONE.canvas;
    const page = await browser.newPage({ viewport: { width: canvas, height: 600 }, deviceScaleFactor: phone ? 3 : 2 });
    const snap = async (name: string, html: string, target: string): Promise<void> => {
      await page.setContent(`<style>${FONTS[lang]}${CSS}</style>${html}`);
      await page.evaluate(() => document.fonts.ready);
      await inspect(page, `${lang}/${name}`, canvas);
      await page.locator(target).first().screenshot({ path: `${dir}/${name}.png`, omitBackground: true });
      squeeze(`${dir}/${name}.png`);
    };
    for (const p of pictures(lang).filter((x) => x.canvas === canvas)) await snap(p.name, p.html, '.p');
    const name = phone ? 'lens-phone' : 'lens';
    writeFileSync(`${dir}/${name}.svg`, banner(lang, phone ? 'phone' : 'wide', FONTS[lang]));
    // У подписей, которые появятся позже, размеры те же, поэтому проверяем живую шапку, а снимаем неподвижную.
    await page.setContent(`<style>${CSS}</style>${banner(lang, phone ? 'phone' : 'wide', FONTS[lang])}`);
    await page.evaluate(() => document.fonts.ready);
    await inspect(page, `${lang}/${name}`, canvas);
    await snap(name, banner(lang, phone ? 'phone' : 'wide', '', true), 'svg');
    await page.close();
  }
}));
const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
await page.setContent(`<style>${FONTS.en}${CSS}</style>${social()}`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'docs/images/social.png' });
squeeze('docs/images/social.png');
await browser.close();

const files: Record<string, string> = {};
for (const f of ['docs/images/social.png', ...LANGS.flatMap((l) => ['lens', 'lens-phone'].flatMap((n) => [`docs/images/${l}/${n}.svg`, `docs/images/${l}/${n}.png`]).concat(pictures(l).map((p) => `docs/images/${l}/${p.name}.png`)))]) {
  const size = statSync(f).size;
  files[f] = createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16);
  console.log(`${String(Math.round(size / 1024)).padStart(4)} КБ  ${f}`);
  if (size > LIMIT) bad.push(`${f}: больше ${LIMIT / 1000} КБ`);
}
if (bad.length > 0) { console.error(bad.join('\n')); process.exitCode = 1; } else writeFileSync(NOTE, `${JSON.stringify({ print: print(), files }, null, 1)}\n`);
