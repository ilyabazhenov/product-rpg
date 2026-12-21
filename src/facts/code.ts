import { join } from 'node:path';
import { readText } from '../platform/files.ts';
import { isCode, isOwnCode, isTest } from '../core/files.ts';
import { committed, measured, plural, type Fact, type FactInput } from './types.ts';

export interface Code { files: Map<string, string[]>; lines: number }

export async function readCode(x: FactInput): Promise<Code> {
  const files = new Map<string, string[]>();
  let lines = 0;
  for (const f of x.files.filter(isOwnCode)) {
    const t = await readText(join(x.dir, f));
    if (t === null || /@generated|DO NOT EDIT|сгенерирован/i.test(t.slice(0, 400))) continue;
    const l = t.split('\n');
    files.set(f, l);
    lines += l.length;
  }
  return { files, lines };
}

export const GIANT = 1500;

/** Файл данных: почти все строки — строки, числа и скобки, а не код. */
const isData = (lines: readonly string[]): boolean => lines.filter((l) => /^\s*(["'`[\]{}(),\d].*|[\w'"]+:\s*["'`\d[{].*)?$/.test(l)).length > lines.length * 0.9;

export function giants(code: Code): Fact | null {
  if (code.files.size === 0) return null;
  const big = [...code.files].filter(([, l]) => l.length > GIANT && !isData(l)).sort((a, b) => b[1].length - a[1].length);
  if (big.length === 0) {
    const max = [...code.files].sort((a, b) => b[1].length - a[1].length)[0]!;
    return { verdict: 'yes', why: `Самый длинный файл кода — ${max[1].length} строк`, evidence: [measured('строк в файлах кода', `${max[1].length} ${max[0]}`)] };
  }
  return {
    verdict: 'no', why: `${plural(big.length, 'файл', 'файла', 'файлов')} кода длиннее ${GIANT} строк, самый большой — ${big[0]![1].length}`,
    evidence: [measured('строк в файлах кода', big.slice(0, 8).map(([f, l]) => `${l.length} ${f}`).join('\n'))],
  };
}

/** Последние исправления и менялись ли в них тесты. */
export async function fixesWithTests(x: FactInput): Promise<Fact | null> {
  if (!x.repo) return { verdict: 'unknown', why: 'У проекта нет истории git', evidence: [] };
  const t = await x.git.text(x.repo.dir, ['log', '--no-merges', '-1500', '--name-only', '--format=%x00%H%x01%s', x.repo.ref]);
  if (t === null) return { verdict: 'unknown', why: 'Не удалось прочитать историю', evidence: [] };
  const fixes = t.split('\0').filter(Boolean).map((c) => {
    const [head = '', ...files] = c.split('\n');
    const [hash = '', subject = ''] = head.split('\x01');
    return { hash, subject, files: files.filter(Boolean) };
  }).filter((c) => /^(fix|bugfix|hotfix)\b|^\W*(исправ|почин|чиним)/i.test(c.subject) && c.files.some((f) => isCode(f))).slice(0, 10);
  // Исправления названы по-своему: отличить их от остального может только читающий.
  if (fixes.length < 5 && t.split('\0').length > 40) return null;
  if (fixes.length < 5) return { verdict: 'na', why: 'Исправлений в истории меньше пяти', evidence: [measured('git log', `исправлений ${fixes.length}`)] };
  const good = fixes.filter((c) => c.files.some(isTest));
  const need = Math.ceil(fixes.length * 0.7);
  return {
    verdict: good.length >= need ? 'yes' : 'no', why: `Из последних ${fixes.length} исправлений тесты менялись в ${good.length}`,
    evidence: fixes.slice(0, 6).map((c) => committed(c.hash.slice(0, 10), `${c.files.some(isTest) ? 'с тестом' : 'без теста'}: ${c.subject.slice(0, 100)}`)),
  };
}
