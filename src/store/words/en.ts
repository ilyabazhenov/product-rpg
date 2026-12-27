import type { Same } from '../../lang/index.ts';
import type { ru } from './ru.ts';

export const en: Same<typeof ru> = {
  newer: (hero) => `The hero ${hero} was saved by a newer version of ProductRPG`,
  gone: (hero) => `“${hero}”: ProductRPG no longer checks presentations and research papers`,
  badId: 'Wrong hero number',
  unread: (file) => `Could not read the file ${file}`,
  restored: (hero) => `The file of the hero “${hero}” is damaged, so its previous copy was opened. The latest changes may be missing`,
  dropped: (hero, lost, file) => `Some records in the file of the hero “${hero}” could not be read (${lost.map((x) => ({ tasks: 'quests', accepted: 'accepted findings', objections: 'objections', runs: 'runs', changes: 'stat history', path: 'hero’s path' })[x]).join(', ')}). File: ${file}`,
  mayRemove: (why, file) => `${why}. You can delete the hero’s file: ${file}`,
};
