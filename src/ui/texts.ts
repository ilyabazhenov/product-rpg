import type { Stage } from '../core/types.ts';
import { pick, type Same } from '../lang/index.ts';
import { en } from './texts/en.ts';
import { ru } from './texts/ru.ts';

/** Все слова интерфейса на языке программы. Словари: `texts/ru.ts` и `texts/en.ts`. */
export const T: Same<typeof ru> = pick<Same<typeof ru>>({ ru, en });

/** Пометка истории словами. В файле лежит код; незнакомый показываем как есть. Смену ступени узнаём по `stage`: своего кода у неё нет. */
export const noteText = (note: string, stage?: Stage): string => (Object.hasOwn(T.notes, note) ? T.notes[note as keyof typeof T.notes] : stage ? T.staged[stage] : note);
