import { pick } from '../../lang/index.ts';

/** Почему язык сейчас не сменить. */
export const LANGUAGE = pick({
  ru: {
    busy: 'Идёт проверка. Язык можно сменить, когда она закончится или вы её остановите',
    queued: 'Работы агентов ждут проверки. Язык можно сменить после них',
    unsaved: (why: string) => `Последние изменения не записались, поэтому язык менять рано. ${why}`,
  },
  en: {
    busy: 'A check is running. You can change the language when it finishes or when you stop it',
    queued: 'Work submitted by agents is waiting to be checked. You can change the language after that',
    unsaved: (why: string) => `The latest changes were not saved, so it is too early to change the language. ${why}`,
  },
});
