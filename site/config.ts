/** Всё, что меняется при публикации. `null` — этого ещё нет, и сайт говорит об этом прямо. */
export const SITE: { url: string; repo: string; download: string | null; email: string | null; updated: string } = {
  url: 'https://ilyabazhenov.github.io/product-rpg',
  repo: 'https://github.com/ilyabazhenov/product-rpg',
  download: 'https://github.com/ilyabazhenov/product-rpg/releases/latest/download/ProductRPG.dmg',
  email: null,
  updated: '2026-12-22',
};

/** Папка сайта на сервере: на GitHub Pages сайт лежит не в корне. */
export const BASE = new URL(SITE.url).pathname.replace(/\/$/, '');

export const LANGS = ['ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];
/** Как запустить из исходников: раздел README на языке страницы. */
export const RUN: Record<Lang, string> = { ru: `${SITE.repo}/blob/main/docs/README.ru.md#запуск`, en: `${SITE.repo}/blob/main/README.md#try-it` };
export const PAGES = ['home', 'checks', 'tests'] as const;
export type PageId = (typeof PAGES)[number];

export const PATHS: Record<Lang, Record<PageId, string>> = {
  ru: { home: '/', checks: '/proverki/', tests: '/testy/' },
  en: { home: '/en/', checks: '/en/checks/', tests: '/en/tests/' },
};
