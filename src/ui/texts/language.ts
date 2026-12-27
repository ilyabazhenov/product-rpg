import { form, pick, type Lang } from '../../lang/index.ts';

/** Имя языка всегда на нём самом: так его узнает тот, кто не читает на нынешнем. */
export const LANG_NAMES: Record<Lang, string> = { ru: 'Русский', en: 'English' };
/** Имя раздела на двух языках: по нему выход находят и на чужом. */
export const LANG_PART = pick({ ru: 'Язык · Language', en: 'Language · Язык' });
export const LANGUAGE = pick({
  ru: {
    /** О старых ответах характеристики. Языков два, поэтому прежний известен. */
    old: (n: number) => `${n} ${form(n, ['ответ', 'ответа', 'ответов'])} на английском.`, oldText: (tests: boolean) => `Написаны до смены языка. ${tests ? 'Новое испытание' : 'Полная проверка'} перепишет их.`,
    title: 'Язык', system: 'Как на этом Mac', now: 'Сейчас русский', changing: 'Меняем язык',
    busy: (name: string) => `Сейчас проверяем «${name}». Сменить язык можно, когда закончим.`,
    note: 'На этом языке — окно, меню, задания для агентов и новые ответы модели. Уровни от языка не зависят. Прежние ответы модели останутся на том языке, на котором написаны.',
  },
  en: {
    old: (n: number) => `${n} ${form(n, ['answer is', 'answers are'])} in Russian.`, oldText: (tests: boolean) => `Written before you changed the language. A ${tests ? 'new trial' : 'full check'} will rewrite them.`,
    title: 'Language', system: 'Same as this Mac', now: 'Now English', changing: 'Changing the language',
    busy: (name: string) => `Checking “${name}” right now. You can change the language when it’s done.`,
    note: 'Used for the window, the menu, tasks for agents and new answers from the model. Levels don’t depend on the language. Earlier answers from the model stay in the language they were written in.',
  },
});
