import { pick, type Same } from '../../lang/index.ts';
import { en } from './en.ts';
import { ru } from './ru.ts';

export type Words = Same<typeof ru>;
/** Слова расчётов для человека. То, что уходит модели или служит ключом, берут из `ru`: оно не зависит от языка программы. */
export const W: Words = pick<Words>({ ru, en });
export { ru };
