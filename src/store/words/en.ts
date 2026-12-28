import type { Same } from '../../lang/index.ts';
import type { ru } from './ru.ts';

export const en: Same<typeof ru> = {
  newer: (hero) => `The hero ${hero} was saved by a newer version of ProductRPG`,
  gone: (hero) => `“${hero}”: ProductRPG no longer checks presentations and research papers`,
  badId: 'Wrong hero number',
  unread: (file) => `Could not read the file ${file}`,
  restored: (hero) => `The file of the hero “${hero}” is damaged, so its previous copy was opened. The latest changes may be missing`,
  dropped: (hero, lost, file) => `Some records in the file of the hero “${hero}” could not be read (${lost.map((x) => ({ tasks: 'quests', accepted: 'accepted findings', objections: 'objections', runs: 'runs', changes: 'stat history', path: 'hero’s path' })[x]).join(', ')}). File: ${file}`,
  archive: {
    mended: (hero, file) => `The archive of the hero “${hero}” with older history was damaged, and its records were brought back from the spare copy. File: ${file}`,
    lost: (hero, file) => `The archive of the hero “${hero}” with older history is damaged, and not every record could be brought back. File: ${file}`,
    gone: (hero, file) => `The archive of the hero “${hero}” with older history is missing or empty, and there is no spare copy. File: ${file}`,
  },
  settings: {
    reset: (file) => `Neither the settings nor their copy could be read, so the settings were reset. Please enter your model connections and your own prices again. File: ${file}`,
    restored: (file) => `The settings file is damaged, so its previous copy was opened. The latest changes may be missing. File: ${file}`,
    dropped: (file) => `Some model connections or prices in the settings could not be read. File: ${file}`,
  },
  mayRemove: (why, file) => `${why}. You can delete the hero’s file: ${file}`,
};
