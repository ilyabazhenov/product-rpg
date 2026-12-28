import type { Lost } from '../store.ts';

export const ru = {
  newer: (hero: string) => `Герой ${hero} сохранён более новой версией ProductRPG`,
  gone: (hero: string) => `«${hero}»: презентации и исследования ProductRPG больше не проверяет`,
  badId: 'Неверный номер героя',
  unread: (file: string) => `Не прочитан файл ${file}`,
  restored: (hero: string) => `Файл героя «${hero}» повреждён, поэтому открыта его прежняя копия. Последние изменения могли пропасть`,
  dropped: (hero: string, lost: readonly Lost[], file: string) => `В файле героя «${hero}» не прочитались некоторые записи (${lost.map((x) => ({ tasks: 'задания', accepted: 'принятые находки', objections: 'возражения', runs: 'запуски', changes: 'история характеристик', path: 'путь героя' })[x]).join(', ')}). Файл: ${file}`,
  archive: {
    mended: (hero: string, file: string) => `Архив старой истории героя «${hero}» был повреждён, записи вернули из запасной копии. Файл: ${file}`,
    lost: (hero: string, file: string) => `Архив старой истории героя «${hero}» повреждён, вернуть удалось не все записи. Файл: ${file}`,
    gone: (hero: string, file: string) => `Архив старой истории героя «${hero}» пропал или пуст, и запасной копии нет. Файл: ${file}`,
  },
  settings: {
    reset: (file: string) => `Настройки не прочитались, и копия тоже, поэтому они сброшены. Подключения к моделям и свои цены впишите заново. Файл: ${file}`,
    restored: (file: string) => `Файл настроек повреждён, поэтому открыта прежняя копия. Последние изменения могли пропасть. Файл: ${file}`,
    dropped: (file: string) => `В настройках не прочитались некоторые подключения к моделям или цены. Файл: ${file}`,
  },
  mayRemove: (why: string, file: string) => `${why}. Файл героя можно удалить: ${file}`,
};
