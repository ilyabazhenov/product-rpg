import { inspect } from 'node:util';
import { hideSecrets } from '../facts/secrets.ts';

/** Строка для журнала сбоев. Журнал посылают нам, поэтому ключей в нём быть не должно. */
export const journalLine = (parts: readonly unknown[]): string =>
  hideSecrets(parts.map((p) => (typeof p === 'string' ? p : p instanceof Error ? p.stack ?? p.message : inspect(p, { depth: 2 }))).join(' '));
