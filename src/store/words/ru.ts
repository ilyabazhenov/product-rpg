export const ru = {
  newer: (hero: string) => `Герой ${hero} сохранён более новой версией ProductRPG`,
  gone: (hero: string) => `«${hero}»: презентации и исследования ProductRPG больше не проверяет`,
  badId: 'Неверный номер героя',
  unread: (file: string) => `Не прочитан файл ${file}`,
  mayRemove: (why: string, file: string) => `${why}. Файл героя можно удалить: ${file}`,
};
