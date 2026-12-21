/** Что в проекте своё: код, тесты, чужое и сгенерированное. Только по имени файла. */
const CODE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|swift|mm?|h|hpp|cc|cpp|c|kt|java|go|rs|py|rb|php|cs|vue|svelte|dart|exs?|scala)$/i;
const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|[\w.-]*tests|fixtures?|__mocks__|testing)\/|[._-](test|spec|e2e|bench)\.[a-z]+$|Tests?\.swift$|_test\.go$|(^|\/)test_[^/]+\.py$/i;
const MADE = /(^|\/)(vendor|third_party|node_modules|generated|dist|build|docs?|examples?|bench|scripts?|Pods|\.build|mockups?|prototypes?)\/|\.(min|d|generated|gen|pb)\.[a-z]+$/i;

export const isCode = (f: string): boolean => CODE.test(f);
export const isTest = (f: string): boolean => TEST.test(f);
export const isOwnCode = (f: string): boolean => isCode(f) && !isTest(f) && !MADE.test(f);

/** Часть программы: папка сразу под `src`, а без неё — две верхние. */
export function partOf(f: string): string {
  const s = f.split('/').slice(0, -1);
  const i = s.findIndex((x) => /^(src|Sources|lib|app)$/.test(x) && s.length > s.indexOf(x));
  // `desktop/app/src/main`: папка `app` сама содержит `src`.
  const src = s.indexOf('src');
  const at = src >= 0 ? src : i;
  return at >= 0 ? s.slice(0, at + 2).join('/') : s.slice(0, 2).join('/') || '.';
}
