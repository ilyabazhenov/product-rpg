import { pick } from '../../lang/index.ts';
import { en } from './en.ts';
import { ru } from './ru.ts';

export type { Then } from './ru.ts';
/** Словарь выбираем при вызове: этот слой загружается раньше, чем известен язык. */
export const words = (): typeof ru => pick({ ru, en });
