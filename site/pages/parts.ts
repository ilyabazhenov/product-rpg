import { readFileSync } from 'node:fs';
import { BASE, LANGS, PATHS, SITE, type Lang, type PageId } from '../config.ts';
import { draw, VIEW, type Look } from '../look.ts';
import { en } from '../text/en.ts';
import { ru, type Copy } from '../text/ru.ts';

export const COPY: Record<Lang, Copy> = { ru, en };

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const figure = (l: Look, id: string, alt: string, cls = ''): string => `<svg class="fig ${cls}" viewBox="${VIEW}" ${alt ? `role="img" aria-label="${esc(alt)}"` : 'aria-hidden="true"'}>${draw(l, id)}</svg>`;

let n = 0;
/** Лицо Пруфа из файлов бренда; внутренние имена разводим, чтобы два лица на странице не спорили. */
export function face(mood: 'checking' | 'proven' | 'wound' | 'unknown', alt = ''): string {
  n += 1;
  const svg = readFileSync(`docs/brand/proof/${mood}.svg`, 'utf8').trim();
  return svg.replace(/\b(C[BF]\d+)\b/g, `$1x${n}`).replace(/<svg[^>]*>/, `<svg class="face" viewBox="30 30 196 196" ${alt ? `role="img" aria-label="${esc(alt)}"` : 'aria-hidden="true"'}>`);
}

/** Пруф для золотого фона, без плитки: рядом с именем он всегда на том же золотом фоне, и плитка на нём не видна. */
const MARK = /<rect[^>]*\/>(.*)<\/svg>/s.exec(readFileSync('docs/brand/logos/proof-gold.svg', 'utf8'))![1]!;
export const mark = (attrs: string): string => `<svg ${attrs} viewBox="26 27 204 204" aria-hidden="true">${MARK}</svg>`;
const word = 'Product<b>RPG</b>';

export interface Page { lang: Lang; id: PageId | 'notFound'; css: string; js: string }

/** Адрес внутри сайта от нынешней страницы: сайт открывается и из вложенной папки. Кроме страницы 404: сервер отдаёт её по любому адресу, поэтому пути в ней полные, вместе с папкой сайта. */
export function link(from: Page, to: string): string {
  if (from.id === 'notFound') return BASE + to;
  const depth = PATHS[from.lang][from.id].split('/').filter(Boolean).length;
  return `${'../'.repeat(depth) || './'}${to.replace(/^\//, '')}`;
}
export const pathOf = (p: Page, id: PageId): string => link(p, PATHS[p.lang][id]);

function head(p: Page): string {
  const t = COPY[p.lang];
  const meta = p.id === 'notFound' ? { title: `404 — ${t.end.rights}`, description: t.notFound.text } : t.meta[p.id];
  const abs = (l: Lang): string => SITE.url + PATHS[l][p.id === 'notFound' ? 'home' : p.id];
  const seo = p.id === 'notFound' ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${abs(p.lang)}">
${LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${abs(l)}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${abs('en')}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ProductRPG">
<meta property="og:title" content="${esc(meta.title)}">
<meta property="og:description" content="${esc(meta.description)}">
<meta property="og:url" content="${abs(p.lang)}">
<meta property="og:locale" content="${t.locale}">
<meta property="og:locale:alternate" content="${COPY[p.lang === 'ru' ? 'en' : 'ru'].locale}">
<meta property="og:image" content="${SITE.url}/assets/og-${p.lang}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(`${t.hero.left} ${t.hero.right}`)}">
<meta name="twitter:card" content="summary_large_image">`;
  const font = p.lang === 'ru' ? ['cyrillic', 'latin'] : ['latin'];
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(meta.title)}</title>
<meta name="description" content="${esc(meta.description)}">
${seo}
<meta name="theme-color" content="#f0ab3c">
<link rel="icon" href="${link(p, '/assets/icon.svg')}" type="image/svg+xml">
<link rel="icon" href="${link(p, '/favicon.ico')}" sizes="32x32">
<link rel="apple-touch-icon" href="${link(p, '/assets/touch.png')}">
${font.map((f) => `<link rel="preload" href="${link(p, `/assets/golos-${f}.woff2`)}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<link rel="stylesheet" href="${link(p, `/${p.css}`)}">`;
}

/** Разметка для поиска: только то, что правда уже сейчас. */
function jsonLd(p: Page): string {
  if (p.id === 'notFound') return '';
  const t = COPY[p.lang];
  const url = SITE.url + PATHS[p.lang][p.id];
  const home = SITE.url + PATHS[p.lang].home;
  const app = { '@type': 'SoftwareApplication', '@id': `${home}#app`, name: 'ProductRPG', applicationCategory: 'DeveloperApplication', operatingSystem: 'macOS 13+', description: t.meta.home.description, url: home, image: `${SITE.url}/assets/og-${p.lang}.png`, ...(SITE.download ? { downloadUrl: SITE.download } : {}) };
  const graph: object[] = p.id === 'home'
    ? [{ '@type': 'WebSite', '@id': `${home}#site`, name: 'ProductRPG', url: home, inLanguage: p.lang }, app,
      { '@type': 'FAQPage', inLanguage: p.lang, mainEntity: t.faq.items.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: i.a } })) }]
    : [{ '@type': 'TechArticle', headline: t[p.id].title, description: t.meta[p.id].description, url, inLanguage: p.lang, dateModified: SITE.updated, image: `${SITE.url}/assets/og-${p.lang}.png`, author: { '@type': 'Organization', name: 'ProductRPG', url: home } },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'ProductRPG', item: home }, { '@type': 'ListItem', position: 2, name: t.nav[p.id], item: url }] }];
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`;
}

export function shell(p: Page, body: string): string {
  const t = COPY[p.lang];
  const other: Lang = p.lang === 'ru' ? 'en' : 'ru';
  const home = pathOf(p, 'home');
  const on = (id: PageId): string => (p.id === id ? ' aria-current="page"' : '');
  const build = p.id === 'home' ? '#hero-builder' : `${home}#hero-builder`;
  return `<!doctype html>
<html lang="${p.lang}">
<head>
${head(p)}
${jsonLd(p)}
<script>document.documentElement.classList.add('js')</script>
</head>
<body class="page-${p.id}">
<a class="skip" href="#main">${t.skip}</a>
<header class="top">
  <a class="logo" href="${home}" aria-label="${esc(t.nav.home)}">${mark('class="mark"')}<span>${word}</span></a>
  <nav aria-label="${t.nav.label}">
    <a href="${pathOf(p, 'checks')}"${on('checks')}>${t.nav.checks}</a>
    <a href="${p.id === 'home' ? '#how' : `${home}#how`}">${t.nav.how}</a>
    <a href="${p.id === 'home' ? '#faq' : `${home}#faq`}">${t.nav.faq}</a>
  </nav>
  <a class="lang repo" href="${SITE.repo}">${t.nav.repo}</a>
  <a class="lang" href="${link(p, PATHS[other][p.id === 'notFound' ? 'home' : p.id])}" hreflang="${other}" lang="${other}" aria-label="${t.other}">${t.otherShort}</a>
</header>
<main id="main">
${body}
</main>
<footer class="end">
  <div class="end-text">
    <p class="end-title">${t.end.title}</p>
    <a class="btn" href="${build}">${t.hero.cta}</a>
  </div>
  <div class="end-proof" data-eyes>${face('proven', t.end.proofAlt)}</div>
  <div class="end-line">
    <span>${t.end.rights}</span>
    <a href="${pathOf(p, 'checks')}">${t.nav.checks}</a>
    <a href="${pathOf(p, 'tests')}">${t.nav.tests}</a>
    ${SITE.email ? `<a href="mailto:${SITE.email}">${t.end.mail}</a>` : ''}
    <a href="${SITE.repo}/issues">${t.end.report}</a>
    <a href="${link(p, PATHS[other][p.id === 'notFound' ? 'home' : p.id])}" hreflang="${other}" lang="${other}">${t.other}</a>
    <span>${t.end.updated} ${new Date(SITE.updated).toLocaleDateString(p.lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
  </div>
</footer>
<script type="module" src="${link(p, `/${p.js}`)}"></script>
</body>
</html>
`;
}
