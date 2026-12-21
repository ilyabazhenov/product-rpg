/** Всё, что меняется при публикации. `null` — этого ещё нет, и сайт говорит об этом прямо. */
export const SITE: { url: string; download: string | null; email: string | null; updated: string } = {
  url: 'https://ilyabazhenov.github.io/product-rpg',
  download: null,
  email: null,
  updated: '2026-12-21',
};

/** Папка сайта на сервере: на GitHub Pages сайт лежит не в корне. */
export const BASE = new URL(SITE.url).pathname.replace(/\/$/, '');

export const LANGS = ['ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export const PAGES = ['home', 'checks', 'tests'] as const;
export type PageId = (typeof PAGES)[number];

export const PATHS: Record<Lang, Record<PageId, string>> = {
  ru: { home: '/', checks: '/proverki/', tests: '/testy/' },
  en: { home: '/en/', checks: '/en/checks/', tests: '/en/tests/' },
};
