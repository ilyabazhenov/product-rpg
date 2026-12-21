import { join } from 'node:path';
import { readText } from '../platform/files.ts';
import type { FactInput } from './types.ts';

/** Репозиторий с выпусками. `feeds` — туда публикует сборщик или оттуда берутся обновления, а не просто есть ссылка. */
export interface ReleaseRepo { repo: string; feeds: boolean }

const NAME = /^[A-Za-z0-9_.-]+$/;
const near = (f: string): boolean => f.split('/').length <= 4 && !/(^|\/)(examples?|samples?|demos?|tests?|__tests__|fixtures|vendor|templates?)\//i.test(f);
const value = (t: string, key: string): string | undefined => new RegExp(`\\b${key}["']?\\s*:\\s*["']?([A-Za-z0-9_.-]+)`).exec(t)?.[1];
/** Сколько знаков вокруг `provider: github` смотрим и сколько таких мест в файле: файл чужой и бывает любым. */
const AROUND = 400;
const PLACES = 10;

/**
 * Репозитории, где лежат выпуски, если это не репозиторий с кодом: куда публикует сборщик, откуда программа берёт
 * обновления и ссылки на выпуски того же владельца. Имена взяты из файлов проекта, поэтому закрытый репозиторий
 * по ним читать нельзя: это проверяет тот, кто читает.
 */
export async function releaseSources(x: FactInput, known: readonly string[]): Promise<ReleaseRepo[]> {
  const out = new Map<string, ReleaseRepo>();
  const add = (owner: string | undefined, repo: string | undefined, feeds: boolean): void => {
    if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || /^\.+$/.test(repo)) return;
    const name = `${owner}/${repo.replace(/\.git$/, '')}`;
    const key = name.toLowerCase();
    if (!known.some((g) => g.toLowerCase() === key) && !out.has(key)) out.set(key, { repo: name, feeds });
  };
  const read = async (re: RegExp): Promise<string[]> => Promise.all(x.files.filter((f) => near(f) && re.test(f)).slice(0, 20).map(async (f) => (await readText(join(x.dir, f))) ?? ''));
  const places = (t: string, re: RegExp): RegExpExecArray[] => { const list: RegExpExecArray[] = []; for (const m of t.matchAll(re)) { list.push(m); if (list.length >= PLACES) break; } return list; };

  // electron-builder: publish → provider: github, owner, repo. Порядок полей любой, поэтому смотрим рядом.
  for (const t of await read(/(^|\/)(package\.json|electron-builder[\w.-]*\.(json5?|ya?ml|[cm]?[jt]s))$/)) {
    for (const m of places(t, /\bprovider["']?\s*:\s*["']?github\b/g)) {
      const before = t.slice(Math.max(0, m.index - AROUND), m.index);
      const after = t.slice(m.index, m.index + AROUND);
      const block = before.slice(Math.max(before.lastIndexOf('{'), before.lastIndexOf('publish'), 0)) + after.split('}')[0]!;
      add(value(block, 'owner'), value(block, 'repo'), true);
    }
  }
  // Sparkle: адрес ленты обновлений.
  for (const t of await read(/(^|\/)([\w.-]*Info\.plist|project\.yml|[\w.-]+\.xcconfig)$/)) {
    for (const m of places(t, /SUFeedURL[\s\S]{0,60}?github\.com\/([\w.-]+)\/([\w.-]+)\/releases/g)) add(m[1], m[2], true);
  }
  const own = new Set([...known, ...[...out.values()].map((r) => r.repo)].map((r) => r.split('/')[0]!.toLowerCase()));
  for (const t of await read(/(^|\/)(README[\w.]*|package\.json|appcast\.xml|index\.html)$/i)) {
    for (const m of places(t, /github\.com\/([\w.-]+)\/([\w.-]+)\/releases\b/g)) if (own.has(m[1]!.toLowerCase())) add(m[1], m[2], false);
  }
  return [...out.values()].slice(0, 3);
}

/** Только имена. */
export const releaseRepos = async (x: FactInput, known: readonly string[]): Promise<string[]> => (await releaseSources(x, known)).map((r) => r.repo);
