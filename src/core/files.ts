/** Что в проекте своё: код, тесты, чужое и сгенерированное. Только по имени файла. */
const CODE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|swift|mm?|h|hpp|cc|cpp|c|kt|java|go|rs|py|rb|php|cs|vue|svelte|dart|exs?|scala)$/i;
const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|[\w.-]*tests|fixtures?|__mocks__|testing)\/|[._-](test|spec|e2e|bench)\.[a-z]+$|Tests?\.swift$|_test\.go$|(^|\/)test_[^/]+\.py$/i;
const MADE = /(^|\/)(vendor|third_party|node_modules|generated|dist|build|docs?|examples?|bench|scripts?|Pods|\.build|mockups?|prototypes?)\/|\.(min|d|generated|gen|pb)\.[a-z]+$/i;

export const isCode = (f: string): boolean => CODE.test(f);
export const isTest = (f: string): boolean => TEST.test(f);
export const isOwnCode = (f: string): boolean => isCode(f) && !isTest(f) && !MADE.test(f);

/** Доступы и установка: не код, но дыру правка здесь открывает так же. */
const ACCESS = /\.(sql|prisma|rules|plist|entitlements|sh|bash|zsh|ps1|tf)$|(^|\/)(Dockerfile|manifest\.json|capabilities\/[^/]+\.json)$/i;
export const isAccess = (f: string): boolean => ACCESS.test(f) && !isTest(f) && !MADE.test(f);

/** Часть программы: папка сразу под `src`, а без неё — две верхние. */
export function partOf(f: string): string {
  const s = f.split('/').slice(0, -1);
  const i = s.findIndex((x) => /^(src|Sources|lib|app)$/.test(x) && s.length > s.indexOf(x));
  // `desktop/app/src/main`: папка `app` сама содержит `src`.
  const src = s.indexOf('src');
  const at = src >= 0 ? src : i;
  return at >= 0 ? s.slice(0, at + 2).join('/') : s.slice(0, 2).join('/') || '.';
}

/** Слайды и документы программа переводит в текст и кладёт в снимок рядом: `talk.pptx` → `talk.pptx.md`. */
export const isOffice = (f: string): boolean => /\.(pptx|docx)$/i.test(f);
export const textOf = (f: string): string => `${f}.md`;
/** Исходник такого текста; у остальных файлов — они сами. Правят его, а не текст. */
export const originalOf = (f: string): string => (/\.(pptx|docx)\.md$/i.test(f) ? f.slice(0, -3) : f);
/** Начало первой строки такого текста. */
export const OFFICE_HEAD = '# Текст из ';
/** Где в исходнике эта строка: слайд или раздел. Заголовки ставит программа, слова автора стоят после «>». */
export function placeAt(file: string, lines: readonly string[], line: number): string | null {
  // Свой файл с таким именем — просто текст: пометка программы стоит в первой строке.
  if (originalOf(file) === file || !lines[0]?.startsWith(OFFICE_HEAD)) return null;
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i -= 1) if (lines[i]!.startsWith('## ')) return lines[i]!.slice(3, 90);
  return null;
}
/** Место для человека: файл и строка, а у слайдов и документов — исходник и слайд. */
export function placeName(e: { file: string; line?: number; place?: string }): string {
  const from = originalOf(e.file);
  if (from !== e.file && e.place) return `${from}, ${e.place[0]!.toLowerCase()}${e.place.slice(1)}`;
  return `${e.file}${e.line ? `:${e.line}` : ''}`;
}
