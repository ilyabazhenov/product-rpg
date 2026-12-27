import type { Same } from '../../lang/index.ts';
import type { ru, Then } from './ru.ts';

const then = (t: Then): string => (t === 'retry' ? ' and try again' : '. Then open ProductRPG again');

export const en: Same<typeof ru> = {
  files: { slow: 'Copying the project took too long', stopped: 'Copying was stopped' },
  git: { config: 'Could not read the git settings' },
  http: { address: 'This doesn’t look like a service address', login: 'Remove the login and password from the address: the key is entered separately', open: 'The address must start with https, or the key and the code will be sent unencrypted' },
  net: { offline: 'No connection', status: (code) => `The server answered ${code}`, odd: 'The server sent something unexpected' },
  socket: { long: 'the path to the data folder is too long' },
  trouble: {
    full: (t) => `The disk is full. Free up some space${then(t)}`,
    closed: (at, t) => `macOS is blocking access to ${at ?? 'the files'}. Open System Settings → Privacy & Security → Files & Folders, allow access for ProductRPG${then(t)}`,
    denied: (at, t) => `No access to ${at ?? 'the files'}. In Finder, choose Get Info for the folder, allow Read & Write${then(t)}`,
    readOnly: (at, t) => `The disk is read-only${at ? `: ${at}` : ''}. Move the folder to a disk you can write to${then(t)}`,
  },
};
