import { lang, type Lang } from '../lang/index.ts';

/**
 * Фразы, по которым программа узнаёт собственный ответ: что его дала она и почему. Они лежат в файлах героев, поэтому узнаём их на всех языках сразу, каким бы ни был нынешний.
 * Прежние слова не меняем. Нужна другая формулировка — добавь её рядом, а старую оставь для чтения.
 */
const MARKS = {
  /** Без чатов «да» не бывает, кто бы ни сказал «неизвестно», модель или программа. */
  blind: { ru: 'Чаты о продукте приложение не читало, поэтому «неизвестно».', en: 'The app did not read chats about the product, so the answer is “unknown”.' },
  /** Ответ был, а доказательство не сошлось: с этих слов начинается причина. */
  unproven: { ru: 'Доказательство не подтвердилось', en: 'The evidence did not check out' },
  /** Модель ответила, но об этой проверке не сказала. */
  noForm: { ru: 'Исполнитель не дал ответа по форме', en: 'The judge did not answer in the expected form' },
  /** Причина у ответа по прежним условиям проверки. По ней же узнаём, что ответ пора пересчитать. */
  outdated: { ru: 'Условия этой проверки изменились: нужна новая оценка', en: 'The conditions of this check have changed: it needs a new assessment' },
  /** Сборку прочитали не всю: ответ пересчитаем сами. */
  unread: { ru: 'готовую сборку прочитать целиком не вышло', en: 'the finished build could not be read in full' },
  /** Пометка второго мнения, когда три запуска ответили по-разному. */
  split: { ru: 'Связанные места не менялись, а ответы разошлись', en: 'The related places did not change, but the answers disagree' },
  /** Спор не решён: ответ остался прежним только потому, что судить было некому. */
  noSecond: { ru: 'Новый ответ был другим, хотя связанные места не менялись. Второго мнения получить не вышло, поэтому остался прежний', en: 'The new answer was different, although the related places did not change. A second opinion was not available, so the previous answer stays' },
  /** Вредоносный пакет удаляют, а не обновляют. */
  evil: { ru: 'Вредоносный пакет', en: 'Malicious package' },
  /** Прошлая проверка находила ошибки типов. */
  badTypes: { ru: 'Проверка типов находит ошибки', en: 'The type check finds errors' },
  /** Объяснение из одних находок составила программа. */
  flaw: { ru: 'Нашлось исключение', en: 'Exception found' },
  flaws: { ru: 'Нашлись исключения', en: 'Exceptions found' },
  /** После этих слов — названные исключения. */
  except: { ru: 'Кроме:', en: 'Except:' },
} satisfies Record<string, Record<Lang, string>>;

export type Mark = keyof typeof MARKS;
/** Фраза на нынешнем языке: её и пишем. */
export const mark = (kind: Mark): string => MARKS[kind][lang()];
const all = (kind: Mark): string[] => Object.values(MARKS[kind]);
/** Начало перечня, который составила программа: фраза и двоеточие. Без двоеточия так может начать и модель. */
export const opensList = (kind: Mark, text: string): boolean => all(kind).some((m) => text.startsWith(`${m}: `));
/** Есть ли в тексте эта фраза на любом языке. */
export const isMarked = (kind: Mark, text: string | undefined): boolean => text !== undefined && all(kind).some((m) => text.includes(m));
export const startsMarked = (kind: Mark, text: string): boolean => all(kind).some((m) => text.startsWith(m));
export const endsMarked = (kind: Mark, text: string): boolean => all(kind).some((m) => text.endsWith(m));
export const isMark = (kind: Mark, text: string | undefined): boolean => text !== undefined && all(kind).includes(text);
/** Текст без этой фразы. */
export const unmarked = (kind: Mark, text: string): string => all(kind).reduce((t, m) => t.replace(m, ''), text).trim();

/** Хвост списка из одних находок: сколько не поместилось. */
const MORE: Record<Lang, { say: (n: number) => string; read: RegExp }> = {
  ru: { say: (n) => ` и ещё ${n}`, read: / и ещё (\d+)\.$/ },
  en: { say: (n) => ` and ${n} more`, read: / and (\d+) more\.$/ },
};
export const more = (n: number): string => MORE[lang()].say(n);
export const moreOf = (text: string): number => { for (const { read } of Object.values(MORE)) { const n = read.exec(text)?.[1]; if (n) return Number(n); } return 0; };

/** Объяснение без хвоста с названными исключениями. */
export const beforeExcept = (why: string): string => all('except').reduce((t, m) => { const i = t.indexOf(`${m} `); return i < 0 ? t : t.slice(0, i > 0 && t[i - 1] === ' ' ? i - 1 : i); }, why);
