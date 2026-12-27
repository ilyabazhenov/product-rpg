import { LANGS, pick } from '../lang/index.ts';
import { STATS, type HeroType, type Stage, type Stat } from './types.ts';

export const STAT_WORDS: Record<(typeof LANGS)[number], Record<Stat, string>> = {
  ru: { ui: 'Интерфейс', sp: 'Скорость', sec: 'Безопасность', arm: 'Надёжность', rel: 'Релиз', arc: 'Архитектура', stk: 'Стек', tst: 'Тесты', agt: 'Агенты', prt: 'Переносимость', ai: 'ИИ', use: 'Польза' },
  en: { ui: 'Interface', sp: 'Speed', sec: 'Security', arm: 'Reliability', rel: 'Release', arc: 'Architecture', stk: 'Stack', tst: 'Tests', agt: 'Agents', prt: 'Portability', ai: 'AI', use: 'Value' },
};
export const STAT_NAMES: Record<Stat, string> = pick(STAT_WORDS);
/** Имя в запросе к модели: оно одно при любом языке программы, иначе смена языка меняла бы условия оценки. */
export const STAT_ASKED = STAT_WORDS.ru;
/** Характеристика по имени на любом языке: чат агента мог запомнить имена с прежнего. */
export const statNamed = (name: string): Stat | undefined => { const n = name.trim().toLowerCase(); return STATS.find((s) => LANGS.some((l) => STAT_WORDS[l][s].toLowerCase() === n)); };
/** Имя посреди фразы: «безопасность», но «ИИ». */
export const inPhrase = (name: string): string => (name === name.toUpperCase() ? name : name.toLowerCase());
/** С какой буквы начинается номер проверки характеристики: по ней узнаём и те, которых больше нет. */
export const STAT_LETTERS: Record<Stat, string> = {
  ui: 'И', sp: 'С', sec: 'Б', arm: 'Н', rel: 'Р', arc: 'А', stk: 'Т', tst: 'К', agt: 'Г', prt: 'П', ai: 'М', use: 'Ц',
};
/** Вещь героя, по которой видна характеристика. */
export const GEAR_NAMES: Record<Stat, string> = pick({
  ru: { ui: 'Плащ', sp: 'Сапоги', sec: 'Щит', arm: 'Доспех', rel: 'Знамя', arc: 'Пояс', stk: 'Наплечники', tst: 'Рукавицы', agt: 'Спутник', prt: 'Сумка', ai: 'Фонарь', use: 'Меч' },
  en: { ui: 'Cape', sp: 'Boots', sec: 'Shield', arm: 'Armor', rel: 'Banner', arc: 'Belt', stk: 'Pauldrons', tst: 'Gauntlets', agt: 'Companion', prt: 'Satchel', ai: 'Lantern', use: 'Sword' },
});
export const STAGE_NAMES: Record<Stage, string> = pick({ ru: { me: 'Для себя', circle: 'Для своих', all: 'Для всех' }, en: { me: 'Just me', circle: 'My circle', all: 'Everyone' } });
export const TYPE_NAMES: Record<HeroType, string> = pick({
  ru: { app: 'Приложение', web: 'Сайт или сервис', ext: 'Расширение', bot: 'Бот', lib: 'Библиотека' },
  en: { app: 'App', web: 'Website or service', ext: 'Extension', bot: 'Bot', lib: 'Library' },
});
export const ROLE_NAMES: Record<HeroType, string> = pick({ ru: { app: 'Рыцарь', web: 'Страж', ext: 'Следопыт', bot: 'Маг', lib: 'Кузнец' }, en: { app: 'Knight', web: 'Guardian', ext: 'Ranger', bot: 'Mage', lib: 'Smith' } });
