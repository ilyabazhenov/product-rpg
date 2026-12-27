import type { Same } from '../../lang/index.ts';
import type { ru } from './ru.ts';

export const en: Same<typeof ru> = {
  about: 'Levels are proven, not given',
  menu: {
    about: 'About ProductRPG', update: 'Check for Updates…', settings: 'Settings…', hide: 'Hide ProductRPG', hideOthers: 'Hide Others', unhide: 'Show All', quit: 'Quit ProductRPG',
    file: 'File', add: 'New Hero…',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    view: 'View', armory: 'Armory', resetZoom: 'Actual Size', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', fullscreen: 'Toggle Full Screen',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', close: 'Close',
    help: 'Help', issue: 'Report a Problem…', journal: 'Show Crash Log',
  },
  request: { foreign: 'Not our page', unknown: 'Unknown request' },
  choose: 'Choose',
  unsaved: { title: 'The latest changes were not saved', text: (why) => `${why}. If you close the app now, they will be lost.`, again: 'Save Again', leave: 'Close Without Saving', reopen: { text: (why) => `${why}. If you reopen the data now, they will be lost.`, leave: 'Reopen Without Saving' } },
  host: { fatal: 'Couldn’t open the hero data', broke: 'The work was interrupted and started again. Repeat the action', dead: 'The app can’t continue. Restart it', reopen: 'Reopening the data' },
  keys: { none: 'The Mac Keychain is unavailable, so there is nowhere to store the key', closed: 'The Mac Keychain didn’t open. Allow access and try again' },
  language: { wrong: 'There is no such language', updating: 'An update is being installed. You can change the language after it', leaving: 'The app is closing', changing: 'The language is already changing', silent: 'The app took too long to answer. Try changing the language again' },
};
