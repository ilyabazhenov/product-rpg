import { pick } from '../../lang/index.ts';
import { en } from './en.ts';
import { ru } from './ru.ts';

/** Словарь выбираем при вызове: язык главный процесс узнаёт позже, чем загружается, и меняет на ходу. */
export const words = (): typeof ru => pick({ ru, en });
