import type { RunnerId } from './types.ts';

interface Read { sources: readonly ({ kind: 'repo' } | { kind: 'folder'; remote: string | null })[]; readers: readonly RunnerId[]; githubReaders?: readonly RunnerId[] }

/** Продукт связан с GitHub: вместе с кодом исполнитель увидит выпуски, автозапуски, обращения и предупреждения об уязвимостях. */
export const onGithub = (h: Pick<Read, 'sources'>): boolean => h.sources.some((s) => s.kind === 'repo' || s.remote !== null);

/** Разрешил ли человек этому исполнителю всё, что тот увидит. Согласие только на код данных с GitHub не открывает. */
export const mayRead = (h: Read, by: RunnerId): boolean => h.readers.includes(by) && (!onGithub(h) || (h.githubReaders ?? []).includes(by));
