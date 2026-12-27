/** Языки программы. Новый язык — ещё одна строка здесь и по словарю у каждого слоя: чего не хватает, скажет компилятор. */
export const LANGS = ['ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];
/** Что выбирает человек: `system` — как на Mac. */
export type LangChoice = 'system' | Lang;
export const isLang = (v: unknown): v is Lang => (LANGS as readonly unknown[]).includes(v);
export const isChoice = (v: unknown): v is LangChoice => v === 'system' || isLang(v);

let now: Lang = 'ru';
/** Язык этого процесса. Ставится до загрузки остальных модулей и больше не меняется: на нём держатся константы. */
export const lang = (): Lang => now;
export function setLang(l: Lang): void { now = l; }

/** Русский Mac — русский язык, любой другой — английский. */
export const ofSystem = (first: string | undefined): Lang => (/^ru\b/i.test(first ?? '') ? 'ru' : 'en');
/** Выбор из файла настроек. Кто пользовался программой до появления языков, остаётся на русском: сама она язык не меняет. */
export function choiceOf(saved: unknown): LangChoice {
  const s = typeof saved === 'object' && saved !== null ? saved as { language?: unknown; welcomed?: unknown } : {};
  return isChoice(s.language) ? s.language : s.language === undefined && s.welcomed === true ? 'ru' : 'system';
}
export const langOf = (choice: LangChoice, first: string | undefined): Lang => (choice === 'system' ? ofSystem(first) : choice);

/** Пометка языка у записанного текста. Русский не помечаем: так записаны все прежние. */
export const tagged = (): { lang?: Lang } => (now === 'ru' ? {} : { lang: now });
/** Текст записан не на нынешнем языке. */
export const isForeign = (x: { lang?: Lang } | undefined): boolean => x !== undefined && (x.lang ?? 'ru') !== now;

/** Словарь на языке процесса. */
export const pick = <T>(words: Record<Lang, T>): T => words[now];

/** Тот же набор слов на другом языке: ключи и аргументы те же, а тексты свои. Тройка строк — формы числа: в другом языке их может быть две. */
export type Same<T> = T extends string ? string : T extends (...a: infer A) => infer R ? (...a: A) => Same<R> : T extends readonly [string, string, string] ? Forms : T extends readonly unknown[] ? { readonly [K in keyof T]: Same<T[K]> } : T extends object ? { readonly [K in keyof T]: Same<T[K]> } : T;

/** Для дат и чисел. */
export const LOCALES: Record<Lang, string> = { ru: 'ru-RU', en: 'en-US' };
export const locale = (): string => LOCALES[now];

/** Формы слова при числе: русскому нужны три (место, места, мест), английскому две — третью он не читает. */
export type Forms = readonly [one: string, few: string, many?: string];
const RULES: Record<Lang, Intl.PluralRules> = { ru: new Intl.PluralRules('ru'), en: new Intl.PluralRules('en') };
export function form(n: number, forms: Forms): string {
  const rule = RULES[now].select(n);
  return now === 'en' ? forms[rule === 'one' ? 0 : 1] : rule === 'one' ? forms[0] : rule === 'few' ? forms[1] : forms[2] ?? forms[1];
}
/** Дробь с запятой или точкой: «1,3» и «1.3». */
export const decimal = (n: string): string => (now === 'ru' ? n.replace('.', ',') : n);
