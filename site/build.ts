import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build as bundle } from 'esbuild';
import { LANGS, PAGES, PATHS, SITE, type Lang } from './config.ts';
import { home } from './pages/home.ts';
import { checks, notFound, tests } from './pages/inner.ts';

const FONTS = 'node_modules/@fontsource-variable/golos-text';
const RENDER = { home, checks, tests };
const tag = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8);

async function css(): Promise<string> {
  const parts = await Promise.all(['base', 'home', 'inner'].map((f) => readFile(`site/styles/${f}.css`, 'utf8')));
  const r = await bundle({ stdin: { contents: parts.join('\n'), loader: 'css' }, minify: true, write: false });
  return r.outputFiles[0]!.text;
}
async function js(lang: Lang): Promise<string> {
  const r = await bundle({ entryPoints: [`site/client/${lang}.ts`], bundle: true, minify: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false });
  return r.outputFiles[0]!.text;
}

/** Собирает сайт целиком и возвращает страницы: путь файла → текст. */
export async function buildSite(out: string): Promise<Map<string, string>> {
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'assets'), { recursive: true });
  const [style, ...scripts] = await Promise.all([css(), ...LANGS.map(js)]);
  const files = new Map<string, string>();
  const cssName = `site.${tag(style!)}.css`;
  files.set(cssName, style!);
  LANGS.forEach((lang, i) => {
    const jsName = `${lang}.${tag(scripts[i]!)}.js`;
    files.set(jsName, scripts[i]!);
    for (const id of PAGES) files.set(`${PATHS[lang][id].slice(1)}index.html`, RENDER[id]({ lang, id, css: cssName, js: jsName }));
    if (lang === 'ru') files.set('404.html', notFound({ lang, id: 'notFound', css: cssName, js: jsName }));
  });
  const alternates = (id: (typeof PAGES)[number]): string => [...LANGS.map((l) => [l, l] as const), ['x-default', 'en'] as const].map(([h, l]) => `<xhtml:link rel="alternate" hreflang="${h}" href="${SITE.url}${PATHS[l][id]}"/>`).join('');
  files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${PAGES.flatMap((id) => LANGS.map((l) => `<url><loc>${SITE.url}${PATHS[l][id]}</loc><lastmod>${SITE.updated}</lastmod>${alternates(id)}</url>`)).join('\n')}\n</urlset>\n`);
  files.set('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`);

  for (const [name, text] of files) {
    await mkdir(dirname(join(out, name)), { recursive: true });
    await writeFile(join(out, name), text);
  }
  const copies: [string, string][] = [
    ...['cyrillic', 'latin'].map((f): [string, string] => [`${FONTS}/files/golos-text-${f}-wght-normal.woff2`, `assets/golos-${f}.woff2`]),
    [`${FONTS}/LICENSE`, 'assets/golos-LICENSE.txt'],
    ['docs/brand/logos/icon-small.svg', 'assets/icon.svg'],
    ...['og-ru.png', 'og-en.png', 'touch.png', 'app.webp', 'app-phone.webp'].map((f): [string, string] => [`site/assets/${f}`, `assets/${f}`]),
    ['site/assets/favicon.ico', 'favicon.ico'],
  ];
  await Promise.all(copies.map(([from, to]) => copyFile(from, join(out, to))));
  return files;
}
