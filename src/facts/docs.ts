import { join, normalize } from 'node:path';
import { isTest } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import type { FactInput } from './types.ts';

/** Похоже на путь: есть папка или известное окончание. */
export const PATH = /^(?:\.{0,2}\/)?[\w.@-]+(?:\/[\w.@*-]+)+\/?$|^[\w.-]+\.(?:md|ts|tsx|js|mjs|json|swift|py|sh|yml|yaml|toml|css|html)$/;
export const NOT_PATH = /^(https?:|~|\/|@[\w-]+\/[\w-]+$)|[<>{}$…]|\.\.\.|^node_modules|^(dist|build|release|out|coverage)\b|^\.env|^origin\//;

export interface Paths { /** Такой файл или папка в проекте есть. */ ok(from: string, p: string): boolean; /** Путь внутри проекта, а не адрес метода, имя репозитория или файл соседней папки. */ about(from: string, p: string): boolean }

export function projectPaths(x: Pick<FactInput, 'files' | 'left'>): Paths {
  const all = [...x.files, ...x.left];
  const have = new Set(all);
  const dirs = new Set(all.flatMap((f) => f.split('/').slice(0, -1).map((_, i, s) => s.slice(0, i + 1).join('/'))));
  const names = new Set(all.map((f) => f.split('/').at(-1)!));
  const roots = new Set(all.map((f) => f.split('/')[0]!));
  return {
    ok(from, p) {
      const clean = p.replace(/[/*]+$/, '').replace(/\/\*\*?.*$/, '').replace(/:\d+(-\d+)?$/, '');
      const tries = [normalize(clean), normalize(join(from, '..', clean))].map((t) => t.replace(/^\.\//, '').replace(/\/$/, ''));
      return tries.some((t) => have.has(t) || dirs.has(t)) || (!clean.includes('/') && names.has(clean)) || all.some((f) => f.endsWith(`/${clean}`)) || [...dirs].some((d) => d.endsWith(`/${clean}`));
    },
    about(from, p) {
      if (!p.includes('/')) return p.endsWith('.md');
      const at = p.startsWith('.') && !roots.has(p.split('/')[0]!) ? normalize(join(from, '..', p)) : p;
      return !at.startsWith('..') && roots.has(at.split('/')[0]!);
    },
  };
}

const DOC = /(^|\/)(ARCHITECTURE|DEVELOPMENT|DEVELOPING|CONTRIBUTING|CONCEPT|DESIGN|README|CLAUDE|AGENTS)[^/]*\.md$|(^|\/)docs\/[^/]*(architect|design|структур|устройств|архитект)[^/]*\.md$/i;
const FAR = /(^|\/)(vendor|third_party|node_modules|bench|examples?|fixtures?|templates?|prototypes?)\//i;
/** Имя из кода: заглавная буква внутри слова. */
const NAME = /^[A-Za-z_]\w{4,}$/;
const MIXED = /[a-z][A-Z]|[A-Z]{2,}[a-z]/;

/** Имена и пути из описаний устройства, которых нет в проекте. Подсказка, что проверить: слово может быть чужим. */
export async function docsVsCode(x: FactInput): Promise<string | null> {
  const docs = x.files.filter((f) => DOC.test(f) && !FAR.test(f)).slice(0, 12);
  if (docs.length === 0) return null;
  const words = new Set<string>();
  for (const f of x.files) if (!/\.(md|mdx|txt)$/i.test(f) && !isTest(f)) for (const m of ((await readText(join(x.dir, f))) ?? '').matchAll(/\w{5,}/g)) words.add(m[0]);
  const paths = projectPaths(x);
  const out: string[] = [];
  for (const f of docs) {
    const seen = new Set<string>();
    for (const [i, l] of ((await readText(join(x.dir, f))) ?? '').split('\n').entries()) for (const m of l.matchAll(/`([^`]+)`/g)) {
      const p = m[1]!.trim().replace(/\(\)$/, '');
      if (seen.has(p)) continue;
      seen.add(p);
      const lost = NAME.test(p) && MIXED.test(p) ? !words.has(p) : PATH.test(p) && !NOT_PATH.test(p) && paths.about(f, p) && !paths.ok(f, p);
      if (lost) out.push(`- ${f}:${i + 1}: ${p}`);
    }
  }
  return `# Сверка описаний с кодом\n\nОписания: ${docs.join(', ')}.\n\n${out.length ? `Этих имён и путей в проекте не нашлось. Это не ошибки, а места, которые стоит проверить: имя может быть чужим или нарочно сказано об удалённом.\n\n${out.slice(0, 60).join('\n')}` : 'Все имена и пути из описаний в проекте есть.'}\n`;
}
