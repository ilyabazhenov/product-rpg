import { isAbsolute } from 'node:path';
import { W } from './words/index.ts';

/** Всё про ссылку на чат Claude Code — только здесь: её формат могут поменять. */
export const LINK_LIMIT = 5000;

export function chatLink(folder: string, text: string): string {
  if (!isAbsolute(folder) || folder.split('/').includes('..')) throw new Error(W.badFolder);
  return `claude://code/new?folder=${encodeURIComponent(folder)}&q=${encodeURIComponent(text.slice(0, LINK_LIMIT))}`;
}

export const isChatLink = (url: string): boolean => url.startsWith('claude://code/new?folder=');
