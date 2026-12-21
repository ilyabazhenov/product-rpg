import { join, normalize } from 'node:path';
import { readText } from '../platform/files.ts';
import { secretIn } from './secrets.ts';
import { found, looked, measured, plural, type Fact, type FactInput } from './types.ts';

const ROOT = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.cursorrules', '.github/copilot-instructions.md'];
const NO_RULES: Fact = { verdict: 'no', why: 'Файла правил для агента нет', evidence: [looked(...ROOT)] };

export interface Rule { file: string; lines: string[] }

/** Правила, которые грузятся в каждый чат: корневые файлы и всё, что они подключают через `@путь`. */
export async function rules(x: FactInput): Promise<Rule[]> {
  const have = new Set(x.files);
  const queue = ROOT.filter((f) => have.has(f));
  const out: Rule[] = [];
  const seen = new Set<string>();
  while (queue.length > 0 && out.length < 30) {
    const f = queue.shift()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const t = await readText(join(x.dir, f));
    if (t === null) continue;
    const lines = t.split('\n');
    // CLAUDE.md, который только подключает AGENTS.md, не удваивает правила.
    out.push({ file: f, lines });
    for (const l of lines) for (const m of l.matchAll(/(?:^|\s)@([\w./-]+\.\w+)/g)) {
      const to = normalize(join(f, '..', m[1]!));
      if (have.has(to)) queue.push(to);
    }
    // «Прочитай X» обязывает читать и его.
    for (const l of lines) if (/обязательно|всегда|сначала|перед (?:началом|работой)|must|always|first/i.test(l) && /прочита|читай|read/i.test(l)) {
      for (const m of l.matchAll(/([\w./-]+\.md)\b/g)) { const to = normalize(join(f, '..', m[1]!)); if (have.has(to)) queue.push(to); }
    }
  }
  return out;
}

export function short(list: readonly Rule[]): Fact {
  if (list.length === 0) return NO_RULES;
  const n = (r: Rule): number => r.lines.filter((l) => l.trim() !== '').length;
  const total = list.reduce((a, r) => a + n(r), 0);
  return {
    verdict: total <= 200 ? 'yes' : 'no', why: `В каждый чат грузится ${plural(total, 'строка', 'строки', 'строк')} правил, предел 200`,
    evidence: [measured('непустых строк в правилах', list.map((r) => `${n(r)} ${r.file}`).join('\n'))],
  };
}

const PATH = /^(?:\.{0,2}\/)?[\w.@-]+(?:\/[\w.@*-]+)+\/?$|^[\w.-]+\.(?:md|ts|tsx|js|mjs|json|swift|py|sh|yml|yaml|toml|css|html)$/;

/** Пути и команды из правил, которых в проекте нет. Берём только то, что названо как код. */
export async function realRules(x: FactInput, list: readonly Rule[]): Promise<Fact> {
  if (list.length === 0) return NO_RULES;
  const all = [...x.files, ...x.left];
  const have = new Set(all);
  const dirs = new Set(all.flatMap((f) => f.split('/').slice(0, -1).map((_, i, s) => s.slice(0, i + 1).join('/'))));
  const names = new Set(all.map((f) => f.split('/').at(-1)!));
  const scripts = new Set<string>();
  for (const f of x.files.filter((p) => /(^|\/)package\.json$/.test(p))) {
    try { const j = JSON.parse((await readText(join(x.dir, f))) ?? '{}') as { scripts?: Record<string, string> }; Object.keys(j.scripts ?? {}).forEach((s) => scripts.add(s)); } catch { /* не разобрался */ }
  }
  const targets = new Set<string>();
  for (const f of x.files.filter((p) => /(^|\/)Makefile$/.test(p))) for (const m of ((await readText(join(x.dir, f))) ?? '').matchAll(/^([\w-]+):/gm)) targets.add(m[1]!);

  const bad: { file: string; line: number; text: string; what: string }[] = [];
  let checked = 0;
  const pathOk = (from: string, p: string): boolean => {
    const clean = p.replace(/[/*]+$/, '').replace(/\/\*\*?.*$/, '').replace(/:\d+(-\d+)?$/, '');
    const tries = [normalize(clean), normalize(join(from, '..', clean))].map((t) => t.replace(/^\.\//, '').replace(/\/$/, ''));
    return tries.some((t) => have.has(t) || dirs.has(t)) || (!clean.includes('/') && names.has(clean)) || all.some((f) => f.endsWith(`/${clean}`)) || [...dirs].some((d) => d.endsWith(`/${clean}`));
  };
  const roots = new Set(all.map((f) => f.split('/')[0]!));
  /** Путь внутри проекта, а не адрес метода, имя репозитория или файл соседней папки. */
  const aboutProject = (from: string, p: string): boolean => {
    if (!p.includes('/')) return p.endsWith('.md');
    const at = p.startsWith('.') && !roots.has(p.split('/')[0]!) ? normalize(join(from, '..', p)) : p;
    return !at.startsWith('..') && roots.has(at.split('/')[0]!);
  };
  for (const r of list) {
    let fence = false;
    for (const [i, l] of r.lines.entries()) {
      if (/^\s*```/.test(l)) { fence = !fence; continue; }
      const pieces = fence ? [l.trim()] : [...l.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
      for (const p of pieces) {
        const cmd = /(?:^|&&\s*|;\s*)(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/.exec(p);
        const make = /^make\s+([\w-]+)/.exec(p);
        if (cmd && !/^(install|i|ci|add|remove|exec|dlx|init|publish|link|run|test|start|outdated|audit|view|pack|version|create|prefix|root|x|-.*)$/.test(cmd[1]!)) { checked += 1; if (!scripts.has(cmd[1]!)) bad.push({ file: r.file, line: i + 1, text: l, what: p }); } else if (cmd && /^(test|start)$/.test(cmd[1]!)) { checked += 1; if (!scripts.has(cmd[1]!)) bad.push({ file: r.file, line: i + 1, text: l, what: p }); } else if (make) { checked += 1; if (!targets.has(make[1]!)) bad.push({ file: r.file, line: i + 1, text: l, what: p }); } else if (PATH.test(p) && !/^(https?:|~|\/|@[\w-]+\/[\w-]+$)|[<>{}$…]|\.\.\.|^node_modules|^(dist|build|release|out|coverage)\b|^\.env|^origin\//.test(p)) {
          if (!aboutProject(r.file, p)) continue;
          checked += 1;
          if (!pathOk(r.file, p)) bad.push({ file: r.file, line: i + 1, text: l, what: p });
        }
      }
    }
  }
  const uniq = [...new Map(bad.map((b) => [b.what, b])).values()];
  if (checked === 0) return { verdict: 'na', why: 'В правилах нет путей и команд', evidence: [looked(...list.map((r) => r.file))] };
  if (uniq.length === 0) return { verdict: 'yes', why: `Все пути и команды в правилах настоящие: сверено ${checked}`, evidence: [measured('сверка путей и команд', `${checked} из ${checked}`)] };
  return {
    verdict: uniq.length <= 3 ? 'almost' : 'no', why: `В правилах ${plural(uniq.length, 'устаревший путь или команда', 'устаревших пути или команды', 'устаревших путей и команд')}: ${uniq.slice(0, 4).map((b) => b.what).join(', ')}`,
    evidence: uniq.slice(0, 6).map((b) => found(b.file, b.text, b.line)),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Общие настройки агента в git: ключи и разрешение на любые команды. */
export async function safeSettings(x: FactInput): Promise<Fact> {
  const files = x.files.filter((f) => /(^|\/)(\.claude\/(settings[\w.]*\.json|commands\/.*|skills\/.*|agents\/.*|hooks\/.*)|\.mcp\.json|\.codex\/.*|\.cursor\/.*|CLAUDE\.md|AGENTS\.md)$/.test(f));
  if (files.length === 0) return { verdict: 'yes', why: 'Настроек агента в git нет, значит, и лишнего они не дают', evidence: [looked('.claude', '.mcp.json', '.codex', '.cursor')] };
  for (const f of files) {
    const t = (await readText(join(x.dir, f))) ?? '';
    const lines = t.split('\n');
    const key = lines.findIndex((l) => secretIn(l) !== null);
    if (key >= 0) return { verdict: 'no', why: `В ${f} лежит ${secretIn(lines[key]!)}`, evidence: [measured(`поиск ключей в ${f}`, `строка ${key + 1}: ${secretIn(lines[key]!)}`)] };
    if (/settings[\w.]*\.json$/.test(f)) {
      let j: unknown;
      try { j = JSON.parse(t); } catch { continue; }
      const p = isObj(j) && isObj(j.permissions) ? j.permissions : {};
      const any = (Array.isArray(p.allow) ? p.allow : []).find((a) => typeof a === 'string' && /^(\*|Bash|Bash\(\*?(:\*)?\))$/.test(a)) as string | undefined;
      const mode = p.defaultMode === 'bypassPermissions' ? 'bypassPermissions' : undefined;
      const what = any ?? mode;
      if (what) { const n = lines.findIndex((l) => l.includes(what)); return { verdict: 'no', why: `${f} разрешает любые команды без вопроса: ${what}`, evidence: [found(f, lines[n]!, n + 1)] }; }
    }
    const open = lines.findIndex((l) => /^\s*(sandbox_mode\s*=\s*"danger-full-access"|approval_policy\s*=\s*"never")/.test(l));
    if (f.includes('.codex/') && open >= 0) return { verdict: 'no', why: `${f} снимает ограничения: ${lines[open]!.trim()}`, evidence: [found(f, lines[open]!, open + 1)] };
  }
  return { verdict: 'yes', why: `Ключей и разрешения на любые команды нет: просмотрено ${plural(files.length, 'файл', 'файла', 'файлов')}`, evidence: [looked(...files.slice(0, 8))] };
}
