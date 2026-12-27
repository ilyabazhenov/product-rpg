import type { Lost } from '../store.ts';

export const ru = {
  newer: (hero: string) => `Герой ${hero} сохранён более новой версией ProductRPG`,
  gone: (hero: string) => `«${hero}»: презентации и исследования ProductRPG больше не проверяет`,
  badId: 'Неверный номер героя',
  unread: (file: string) => `Не прочитан файл ${file}`,
  restored: (hero: string) => `Файл героя «${hero}» повреждён, поэтому открыта его прежняя копия. Последние изменения могли пропасть`,
  dropped: (hero: string, lost: readonly Lost[], file: string) => `В файле героя «${hero}» не прочитались некоторые записи (${lost.map((x) => ({ tasks: 'задания', accepted: 'принятые находки', objections: 'возражения', runs: 'запуски', changes: 'история характеристик', path: 'путь героя' })[x]).join(', ')}). Файл: ${file}`,
  mayRemove: (why: string, file: string) => `${why}. Файл героя можно удалить: ${file}`,
};
