import { join, normalize } from 'node:path';
import { readText } from '../platform/files.ts';
import { NOT_PATH, PATH, projectPaths } from './docs.ts';
import { secretIn } from './secrets.ts';
import { found, looked, measured, plural, type Fact, type FactInput } from './types.ts';

const ROOT = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.cursorrules', '.github/copilot-instructions.md'];
export const NO_RULES: Fact = { verdict: 'no', why: 'Файла правил для агента нет', evidence: [looked(...ROOT)] };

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

const ELSEWHERE = /(^|\/)(\.claude\/rules|\.cursor\/rules|\.github\/instructions)(\/|$)|(^|\/)\.(windsurfrules|clinerules)/;
/**
 * Нет файла правил — нет и того, что проверяют у правил. null — решает исполнитель: файл есть, правила лежат
 * отдельной папкой или файл в снимок не попал (например, это ссылка).
 */
export const needRules = (x: FactInput, list: readonly Rule[]): Fact | null =>
  (list.length > 0 || x.files.some((f) => ELSEWHERE.test(f)) || x.left.some((f) => ROOT.includes(f) || ELSEWHERE.test(f)) ? null : NO_RULES);

function short(x: FactInput, list: readonly Rule[]): Fact | null {
  if (list.length === 0) return needRules(x, list);
  const n = (r: Rule): number => r.lines.filter((l) => l.trim() !== '').length;
  const total = list.reduce((a, r) => a + n(r), 0);
  return {
    verdict: total <= 200 ? 'yes' : 'no', why: `В каждый чат грузится ${plural(total, 'строка', 'строки', 'строк')} правил, предел 200`,
    evidence: [measured('непустых строк в правилах', list.map((r) => `${n(r)} ${r.file}`).join('\n'))],
  };
}

/** Пути и команды из правил, которых в проекте нет. Берём только то, что названо как код. */
async function realRules(x: FactInput, list: readonly Rule[]): Promise<Fact | null> {
  if (list.length === 0) return needRules(x, list);
  const paths = projectPaths(x);
  const scripts = new Set<string>();
  for (const f of x.files.filter((p) => /(^|\/)package\.json$/.test(p))) {
    try { const j = JSON.parse((await readText(join(x.dir, f))) ?? '{}') as { scripts?: Record<string, string> }; Object.keys(j.scripts ?? {}).forEach((s) => scripts.add(s)); } catch { /* не разобрался */ }
  }
  const targets = new Set<string>();
  for (const f of x.files.filter((p) => /(^|\/)Makefile$/.test(p))) for (const m of ((await readText(join(x.dir, f))) ?? '').matchAll(/^([\w-]+):/gm)) targets.add(m[1]!);

  const bad: { file: string; line: number; text: string; what: string }[] = [];
  let checked = 0;
  for (const r of list) {
    let fence = false;
    for (const [i, l] of r.lines.entries()) {
      if (/^\s*```/.test(l)) { fence = !fence; continue; }
      const pieces = fence ? [l.trim()] : [...l.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
      for (const p of pieces) {
        const cmd = /(?:^|&&\s*|;\s*)(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/.exec(p);
        const make = /^make\s+([\w-]+)/.exec(p);
        if (cmd && !/^(install|i|ci|add|remove|exec|dlx|init|publish|link|run|test|start|outdated|audit|view|pack|version|create|prefix|root|x|-.*)$/.test(cmd[1]!)) { checked += 1; if (!scripts.has(cmd[1]!)) bad.push({ file: r.file, line: i + 1, text: l, what: p }); } else if (cmd && /^(test|start)$/.test(cmd[1]!)) { checked += 1; if (!scripts.has(cmd[1]!)) bad.push({ file: r.file, line: i + 1, text: l, what: p }); } else if (make) { checked += 1; if (!targets.has(make[1]!)) bad.push({ file: r.file, line: i + 1, text: l, what: p }); } else if (PATH.test(p) && !NOT_PATH.test(p)) {
          if (!paths.about(r.file, p)) continue;
          checked += 1;
          if (!paths.ok(r.file, p)) bad.push({ file: r.file, line: i + 1, text: l, what: p });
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

/** Файлы, которые этот подключает через `@путь`. */
const importsOf = (r: Rule): string[] => r.lines.flatMap((l) => [...l.matchAll(/(?:^|\s)@([\w./-]+\.\w+)/g)].map((m) => normalize(join(r.file, '..', m[1]!))));

/** Главный файл правил один, а остальные его подключают: просьбу «прочитай другой файл» агент может и не выполнить. */
function wired(list: readonly Rule[]): Fact {
  const roots = list.filter((r) => ROOT.includes(r.file));
  const main = [...roots].sort((a, b) => b.lines.length - a.lines.length)[0] ?? list[0]!;
  const same = (r: Rule): boolean => r.lines.join('\n').trim() === main.lines.join('\n').trim();
  /** Подключение бывает и через третий файл. */
  const linked = (a: Rule, b: Rule): boolean => {
    const seen = new Set([a.file]);
    for (const f of seen) for (const to of importsOf(list.find((r) => r.file === f) ?? { file: f, lines: [] })) seen.add(to);
    return seen.has(b.file);
  };
  const apart = roots.filter((r) => r !== main && !same(r) && !linked(r, main) && !linked(main, r));
  if (apart.length > 0) return { verdict: 'no', why: `Правила лежат в ${main.file}, а ${apart.map((r) => r.file).join(', ')} его не подключает: нужна строка @${main.file} или символическая ссылка`, evidence: apart.map((r) => found(r.file, r.lines.find((l) => l.trim() !== '') ?? '', r.lines.findIndex((l) => l.trim() !== '') + 1)) };
  return { verdict: 'yes', why: `Агент получает правила сам: ${main.file}`, evidence: [measured('файлы правил в корне', roots.map((r) => r.file).join('\n'))] };
}

const WORST: Record<string, number> = { no: 0, almost: 1, yes: 2 };
/** Г1: правила есть, подключены, верны и короткие. Ответ — по худшему из трёх, причины называем все. */
export async function goodRules(x: FactInput, list: readonly Rule[]): Promise<Fact | null> {
  // Пустой файл — это «правил нет».
  if (list.every((r) => r.lines.every((l) => l.trim() === ''))) return needRules(x, []);
  const all = [wired(list), short(x, list), await realRules(x, list)].filter((f): f is Fact => f !== null && f.verdict !== 'na');
  const worst = Math.min(...all.map((f) => WORST[f.verdict]!));
  const bad = worst === WORST.yes ? all : all.filter((f) => f.verdict !== 'yes');
  return { verdict: all.find((f) => WORST[f.verdict] === worst)!.verdict, why: bad.map((f) => f.why).join('. '), evidence: bad.flatMap((f) => f.evidence).slice(0, 8) };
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
