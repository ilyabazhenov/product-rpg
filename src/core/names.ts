import type { HeroType, Stat } from './types.ts';

export const STAT_NAMES: Record<Stat, string> = {
  ui: 'Интерфейс', sp: 'Скорость', sec: 'Безопасность', arm: 'Надёжность', rel: 'Релиз', arc: 'Архитектура', stk: 'Стек', tst: 'Тесты', agt: 'Агенты', prt: 'Переносимость', ai: 'ИИ', use: 'Польза',
};
/** Вещь героя, по которой видна характеристика. */
export const GEAR_NAMES: Record<Stat, string> = {
  ui: 'Плащ', sp: 'Сапоги', sec: 'Щит', arm: 'Доспех', rel: 'Знамя', arc: 'Пояс', stk: 'Наплечники', tst: 'Рукавицы', agt: 'Спутник', prt: 'Сумка', ai: 'Фонарь', use: 'Меч',
};
export const TYPE_NAMES: Record<HeroType, string> = {
  app: 'Приложение', web: 'Сайт или сервис', ext: 'Расширение', bot: 'Бот или агент', lib: 'Библиотека', deck: 'Презентация', doc: 'Исследование',
};
export const ROLE_NAMES: Record<HeroType, string> = { app: 'Рыцарь', web: 'Страж', ext: 'Следопыт', bot: 'Маг', lib: 'Кузнец', deck: 'Бард', doc: 'Мудрец' };
