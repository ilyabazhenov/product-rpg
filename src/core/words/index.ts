import { pick, type Same } from '../../lang/index.ts';
import { en } from './en.ts';
import { ru } from './ru.ts';

export type Words = Same<typeof ru>;
/** Слова для человека. */
export const W: Words = pick<Words>({ ru, en });

/** Одна причина двум читателям: модели — всегда по-русски, чтобы смена языка не меняла запрос, человеку — на языке программы. */
export interface Reason { ask: string; say: string }
export const reason = (f: (w: Words['proof']) => string): Reason => ({ ask: f(ru.proof), say: f(W.proof) });
