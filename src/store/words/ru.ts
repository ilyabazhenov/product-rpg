export const ru = {
  newer: (hero: string) => `Герой ${hero} сохранён более новой версией ProductRPG`,
  gone: (hero: string) => `«${hero}»: презентации и исследования ProductRPG больше не проверяет`,
  badId: 'Неверный номер героя',
  unread: (file: string) => `Не прочитан файл ${file}`,
  restored: (hero: string) => `Файл героя «${hero}» повреждён, поэтому открыта его прежняя копия. Последние изменения могли пропасть`,
  mayRemove: (why: string, file: string) => `${why}. Файл героя можно удалить: ${file}`,
};
