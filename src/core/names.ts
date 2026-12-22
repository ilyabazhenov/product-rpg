import type { HeroType, Stage, Stat } from './types.ts';

export const STAT_NAMES: Record<Stat, string> = {
  ui: 'Интерфейс', sp: 'Скорость', sec: 'Безопасность', arm: 'Надёжность', rel: 'Релиз', arc: 'Архитектура', stk: 'Стек', tst: 'Тесты', agt: 'Агенты', prt: 'Переносимость', ai: 'ИИ', use: 'Польза',
};
/** Слайды и документы: не код, а слова. */
export const PAPER_NAMES: Partial<Record<HeroType, Record<Stat, string>>> = {
  deck: { ...STAT_NAMES, arc: 'Структура', ui: 'Оформление', arm: 'Достоверность', prt: 'Показ' },
  doc: { ...STAT_NAMES, arc: 'Структура', ui: 'Изложение', arm: 'Достоверность', prt: 'Ссылки' },
};
/** С какой буквы начинается номер проверки характеристики: по ней узнаём и те, которых больше нет. */
export const STAT_LETTERS: Record<Stat, string> = {
  ui: 'И', sp: 'С', sec: 'Б', arm: 'Н', rel: 'Р', arc: 'А', stk: 'Т', tst: 'К', agt: 'Г', prt: 'П', ai: 'М', use: 'Ц',
};
/** Вещь героя, по которой видна характеристика. */
export const GEAR_NAMES: Record<Stat, string> = {
  ui: 'Плащ', sp: 'Сапоги', sec: 'Щит', arm: 'Доспех', rel: 'Знамя', arc: 'Пояс', stk: 'Наплечники', tst: 'Рукавицы', agt: 'Спутник', prt: 'Сумка', ai: 'Фонарь', use: 'Меч',
};
export const STAGE_NAMES: Record<Stage, string> = { me: 'Для себя', circle: 'Для своих', all: 'Для всех' };
export const TYPE_NAMES: Record<HeroType, string> = {
  app: 'Приложение', web: 'Сайт или сервис', ext: 'Расширение', bot: 'Бот или агент', lib: 'Библиотека', deck: 'Презентация', doc: 'Исследование',
};
export const ROLE_NAMES: Record<HeroType, string> = { app: 'Рыцарь', web: 'Страж', ext: 'Следопыт', bot: 'Маг', lib: 'Кузнец', deck: 'Бард', doc: 'Мудрец' };
/** Продукт — слова, а не программа: читаем слайды и документы, тестов и пользователей у него нет. */
export const isPaper = (t: HeroType): boolean => PAPER_NAMES[t] !== undefined;
