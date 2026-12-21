import { join } from 'node:path';
import { readText } from '../platform/files.ts';
import { isCode, isOwnCode, isTest, partOf } from '../core/files.ts';
import { committed, looked, measured, plural, type Fact, type FactInput } from './types.ts';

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

const WINDOW = 10;
/** Доля повторов: строки, входящие в одинаковые куски от 10 строк подряд. */
export function copies(code: Code): Fact | null {
  if (code.lines < 200) return null;
  const seen = new Map<string, { f: string; at: number[] }[]>();
  for (const [f, l] of code.files) {
    const kept = l.map((t, i) => [i, t.replace(/\s+/g, ' ').trim()] as const).filter(([, t]) => t.length > 3 && !/^(\/\/|\*|\/\*|#(?!include)|import |@)/.test(t));
    for (let i = 0; i + WINDOW <= kept.length; i += 1) {
      const part = kept.slice(i, i + WINDOW);
      const key = part.map(([, t]) => t).join('\n');
      const at = { f, at: part.map(([n]) => n) };
      const was = seen.get(key);
      if (was) was.push(at); else seen.set(key, [at]);
    }
  }
  const twice = new Set<string>();
  const by = new Map<string, number>();
  for (const v of seen.values()) if (v.length > 1) for (const { f, at } of v) for (const n of at) {
    const k = `${f}:${n}`;
    if (!twice.has(k)) { twice.add(k); by.set(f, (by.get(f) ?? 0) + 1); }
  }
  const share = (100 * twice.size) / code.lines;
  const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f, n]) => `${n} ${f}`).join('\n');
  return {
    verdict: share < 3 ? 'yes' : 'no', why: `Повторов от ${WINDOW} строк подряд — ${share.toFixed(1).replace('.', ',')}% кода, предел 3%`,
    evidence: [measured('поиск одинаковых кусков кода', `${twice.size} из ${code.lines} строк${top ? `\n${top}` : ''}`)],
  };
}

export async function spread(x: FactInput): Promise<Fact | null> {
  const own = x.files.filter(isOwnCode);
  const parts = new Set(own.map(partOf));
  if (own.length === 0) return null;
  if (parts.size < 2) return { verdict: 'na', why: 'В программе одна часть', evidence: [looked('папки с кодом')] };
  if (!x.repo) return { verdict: 'unknown', why: 'У проекта нет истории git', evidence: [] };
  const t = await x.git.text(x.repo.dir, ['log', '--no-merges', '-50', '--name-only', '--format=%x00%h', x.repo.ref]);
  if (t === null) return { verdict: 'unknown', why: 'Не удалось прочитать историю', evidence: [] };
  const n = t.split('\0').filter((c) => c.trim()).map((c) => new Set(c.split('\n').slice(1).filter(isOwnCode).map(partOf)).size).filter((k) => k > 0).sort((a, b) => a - b);
  if (n.length < 10) return { verdict: 'unknown', why: 'Слишком мало коммитов с кодом, чтобы судить', evidence: [] };
  const m = n.length % 2 ? n[(n.length - 1) / 2]! : (n[n.length / 2 - 1]! + n[n.length / 2]!) / 2;
  return {
    verdict: m <= 3 ? 'yes' : 'no', why: `Обычный коммит трогает ${plural(Math.round(m), 'часть', 'части', 'частей')}, предел 3`,
    evidence: [measured('git log -50 --name-only', `медиана ${m} по ${n.length} коммитам, частей в программе ${parts.size}`)],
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

/** Пары частей, которые импортируют друг друга: подсказка для А3. Только TypeScript и JavaScript. */
export function cycles(code: Code): string[] {
  const has = new Set(code.files.keys());
  const links = new Map<string, number>();
  for (const [f, l] of code.files) {
    if (!/\.[cm]?[jt]sx?$/.test(f)) continue;
    for (const m of l.join('\n').matchAll(/(?:import|export)\s+(type\s+)?(?:[^;'"]*?from\s*)?['"](\.[^'"]+)['"]/g)) {
      if (m[1]) continue;
      const to = join(f, '..', m[2]!).replace(/\.[cm]?[jt]sx?$/, '');
      const hit = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'].map((e) => to + e).find((p) => has.has(p));
      if (!hit || partOf(hit) === partOf(f)) continue;
      const k = `${partOf(f)} → ${partOf(hit)}`;
      links.set(k, (links.get(k) ?? 0) + 1);
    }
  }
  return [...links].flatMap(([k, n]) => {
    const [a, b] = k.split(' → ') as [string, string];
    const back = links.get(`${b} → ${a}`);
    return back && a < b ? [`${a} ⇄ ${b}: ${n} и ${back} импортов`] : [];
  });
}
