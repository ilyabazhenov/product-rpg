import type { Lang } from '../../lang/index.ts';
import { en } from './en.ts';
import { ru } from './ru.ts';

/** Все языки сразу, а не язык процесса: сборка пишет ответы без приложения, пока язык не выбран. */
export const WORDS: Readonly<Record<Lang, typeof ru>> = { ru, en };
