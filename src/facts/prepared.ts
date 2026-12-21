import { createReadStream } from 'node:fs';
import { readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { tryRun } from '../platform/process.ts';
import { exists, readText, removeDir } from '../platform/files.ts';
import { urlAnswers } from '../platform/net.ts';
import { FACTS_DIR } from '../core/evidence.ts';
import { isOwnCode, isTest, partOf } from '../core/files.ts';
import { cycles, readCode } from './code.ts';
import { compareVersions } from './deps.ts';
import { hideSecrets } from './secrets.ts';
import type { FactInput } from './types.ts';

const UI = /\.(tsx|jsx|css|scss|html|vue|svelte|xib|storyboard)$|(^|\/)(ui|views?|screens?|components?|renderer|pages)\//i;
export const isUi = (f: string): boolean => UI.test(f) && !isTest(f);
const DAY = 86_400_000;

export interface Prepared {
  /** Подготовленные файлы, пути от снимка. */
  files: string[];
  lastUi?: string;
  lastCode?: string;
}

export interface PrepareOptions {
  /** Папка продукта на этом Mac: рядом бывают готовые сборки. */
  folder: string | null;
  github: string[];
  chats: { dirs: string[]; exclude: string } | null;
  /** Что приложение узнало само раньше, например итоги испытания. */
  notes?: Record<string, string>;
}

/** Дата последней правки экранов и кода: записи о живых прогонах должны быть новее. */
async function lastChanges(x: FactInput): Promise<{ ui?: string; code?: string }> {
  if (!x.repo) return {};
  const t = await x.git.text(x.repo.dir, ['log', '--no-merges', '-400', '--name-only', '--format=%x00%cI', x.repo.ref]);
  const out: { ui?: string; code?: string } = {};
  for (const c of (t ?? '').split('\0').filter(Boolean)) {
    const [at, ...files] = c.split('\n');
    if (!out.ui && files.some(isUi)) out.ui = at!;
    if (!out.code && files.some((f) => isOwnCode(f))) out.code = at!;
    if (out.ui && out.code) break;
  }
  return out;
}

async function history(x: FactInput): Promise<string | null> {
  if (!x.repo) return null;
  const { dir, ref } = x.repo;
  const [log, tags, first, count] = await Promise.all([
    x.git.text(dir, ['log', '--no-merges', '-200', '--name-only', '--format=%n## %h %cs %s', ref]),
    x.git.text(dir, ['for-each-ref', '--sort=-creatordate', '--count=20', '--format=%(refname:short) %(creatordate:short)', 'refs/tags']),
    x.git.text(dir, ['log', '--reverse', '--format=%h %cs', ref]),
    x.git.text(dir, ['rev-list', '--count', ref]),
  ]);
  const short = (log ?? '').split('\n## ').map((c) => { const l = c.split('\n').filter(Boolean); return l.length > 14 ? [...l.slice(0, 14), `… ещё ${l.length - 14}`].join('\n') : l.join('\n'); }).join('\n## ');
  return `# История git\n\nКоммитов: ${count?.trim() ?? '?'}. Первый: ${first?.split('\n')[0] ?? '?'}\n\nМетки (новые сверху):\n${tags?.trim() || 'меток нет'}\n\n# Последние 200 коммитов с файлами\n${short}\n`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function versions(x: FactInput): Promise<string[]> {
  const out: string[] = [];
  for (const f of x.files.filter((p) => /(^|\/)(package\.json|Info\.plist|project\.yml|.*\.xcconfig|version\.\w+|VERSION|pyproject\.toml|Cargo\.toml)$/.test(p) && p.split('/').length <= 4).slice(0, 20)) {
    const t = (await readText(join(x.dir, f))) ?? '';
    const v = /"version"\s*:\s*"([^"]+)"|CFBundleShortVersionString<\/key>\s*<string>([^<]+)|^version\s*=\s*"([^"]+)"|MARKETING_VERSION\s*[:=]\s*"?([\d.]+)/m.exec(t);
    if (v) out.push(`${f}: ${v[1] ?? v[2] ?? v[3] ?? v[4]}`);
  }
  return out;
}

async function lastTag(x: FactInput): Promise<string | undefined> {
  if (!x.repo) return undefined;
  const list = (await x.git.text(x.repo.dir, ['tag', '--merged', x.repo.ref])) ?? '';
  return list.split('\n').filter((t) => /\d+\.\d+/.test(t)).sort((a, b) => compareVersions(b.replace(/^\D+/, ''), a.replace(/^\D+/, '')))[0];
}

/** Выпуски: что скачивают пользователи и какие исправления до них не дошли. */
async function releases(x: FactInput, github: string[]): Promise<string> {
  const parts = ['# Выпуски', '', 'Версии в коде:', ...(await versions(x))];
  for (const repo of github) {
    if (!x.net) { parts.push('', `GitHub ${repo}: проверка по сети выключена`); continue; }
    const v = await x.net.github(`repos/${repo}/releases?per_page=10`).catch(() => null);
    if (!Array.isArray(v)) { parts.push('', `GitHub ${repo}: не удалось прочитать выпуски`); continue; }
    parts.push('', `GitHub ${repo}: выпусков ${v.length === 10 ? 'не меньше 10' : v.length}`);
    for (const r of v.filter(isObj)) {
      parts.push(`- ${String(r.tag_name)} от ${String(r.published_at ?? r.created_at).slice(0, 10)}${r.draft ? ', черновик' : ''}${r.prerelease ? ', предварительный' : ''}`);
      const assets = (Array.isArray(r.assets) ? r.assets : []).filter(isObj);
      for (const a of assets.slice(0, 8)) parts.push(`  ${String(a.name)} ${(Number(a.size) / 1e6).toFixed(1)} МБ, скачали ${String(a.download_count)}, ${String(a.browser_download_url)}`);
      if (typeof r.body === 'string' && r.body.trim()) parts.push(`  Описание: ${r.body.replace(/\s+/g, ' ').slice(0, 500)}`);
    }
  }
  if (x.repo) {
    const tag = await lastTag(x);
    if (tag) {
      const old = new Date(x.now - 14 * DAY).toISOString();
      const left = await x.git.text(x.repo.dir, ['log', '--no-merges', `--until=${old}`, '--format=- %h %cs %s', `${tag}..${x.repo.ref}`]);
      parts.push('', `Последняя метка версии: ${tag}. Коммиты старше 14 дней, которых в ней нет:`, (left ?? '').split('\n').slice(0, 120).join('\n').trim() || 'таких нет');
    } else parts.push('', 'Меток версий в git нет.');
  }
  return parts.join('\n');
}

/** Чем формат данных и номер версии в коде отличаются от последней метки версии. */
async function released(x: FactInput): Promise<string | null> {
  const tag = await lastTag(x);
  if (!x.repo || !tag) return null;
  const all = ((await x.git.text(x.repo.dir, ['diff', '--name-only', '--no-renames', '--no-ext-diff', tag, x.repo.ref])) ?? '').split('\n').filter(Boolean);
  const data = all.filter((f) => /(schema|migrat|storage|store|database|version|format|model)[^/]*\.\w+$/i.test(f) && !isTest(f)).slice(0, 25);
  const diff = data.length ? await x.git.text(x.repo.dir, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', tag, x.repo.ref, '--', ...data]) : '';
  return `# Отличия кода от метки ${tag}: изменено файлов ${all.length}. Ниже файлы, похожие на хранение данных и версию\n\n${(diff ?? '').slice(0, 200_000)}`;
}

async function automation(x: FactInput, github: string[]): Promise<string | null> {
  if (!x.net || github.length === 0) return null;
  const parts = ['# Автоматические запуски и обращения на GitHub'];
  for (const repo of github) {
    const [runs, alerts, issues] = await Promise.all([
      x.net.github(`repos/${repo}/actions/runs?per_page=15`).catch(() => null),
      x.net.github(`repos/${repo}/dependabot/alerts?state=open&per_page=30`).catch(() => null),
      x.net.github(`repos/${repo}/issues?state=open&per_page=50`).catch(() => null),
    ]);
    parts.push('', `## ${repo}`, 'Запуски:');
    const list = isObj(runs) && Array.isArray(runs.workflow_runs) ? runs.workflow_runs.filter(isObj) : [];
    parts.push(...(list.length ? list.map((r) => `- ${String(r.created_at).slice(0, 10)} ${String(r.name)} (${String(r.event)}): ${String(r.conclusion ?? r.status)}`) : ['запусков нет']));
    parts.push('Предупреждения об уязвимостях:', ...(Array.isArray(alerts) ? alerts.filter(isObj).map((a) => `- ${isObj(a.security_advisory) ? `${String(a.security_advisory.severity)} ${String(a.security_advisory.summary)}` : 'без описания'}`) : ['не прочитаны: нет доступа или выключены']));
    parts.push('Открытые обращения:', ...(Array.isArray(issues) ? issues.filter(isObj).filter((i) => !i.pull_request).map((i) => `- #${String(i.number)} ${String(i.created_at).slice(0, 10)} ${String(i.title)}`) : ['не прочитаны']));
  }
  return parts.join('\n');
}

/** Адреса продукта: сайт, загрузка, обращения. Отвечают ли они, проверяет программа. */
async function site(x: FactInput): Promise<string | null> {
  if (!x.net) return null;
  const urls = new Map<string, string>();
  for (const f of x.files.filter((p) => /(^|\/)(README[\w.]*|package\.json|appcast\.xml|index\.html|PRIVACY[\w.]*)$/i.test(p) && p.split('/').length <= 4).slice(0, 12)) {
    for (const m of ((await readText(join(x.dir, f))) ?? '').matchAll(/https:\/\/[^\s"'<>)\]`]+/g)) {
      const u = m[0].replace(/[.,;:]+$/, '');
      if (!/shields\.io|schema|w3\.org|registry\.npmjs|localhost|example\.(com|org)/.test(u) && !urls.has(u)) urls.set(u, f);
    }
  }
  const list = [...urls].slice(0, 20);
  if (list.length === 0) return null;
  const ok = await Promise.all(list.map(([u]) => urlAnswers(u)));
  return `# Адреса из описания продукта\n\n${list.map(([u, f], i) => `- ${u} — ${ok[i] ? 'отвечает' : 'не отвечает'} (из ${f})`).join('\n')}\n`;
}

const FUSE = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const FUSES = ['runAsNode', 'cookieEncryption', 'nodeOptions', 'nodeCliInspect', 'asarIntegrity', 'onlyLoadAppFromAsar', 'loadBrowserProcessSpecificV8Snapshot', 'grantFileProtocolExtraPrivileges'];

/** Предохранители Electron в готовой сборке: открыты ли отладочные входы. */
async function fuses(app: string): Promise<string | null> {
  const bin = join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework');
  if (!(await exists(bin))) return null;
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(bin, { highWaterMark: 4 << 20 })) {
    const b = Buffer.concat([tail, chunk as Buffer]);
    const at = b.indexOf(FUSE);
    if (at >= 0 && at + FUSE.length + 2 + FUSES.length <= b.length) {
      const from = at + FUSE.length + 2;
      const n = b[from - 1]!;
      return FUSES.slice(0, n).map((f, i) => `${f}: ${b[from + i] === 0x31 ? 'включён' : b[from + i] === 0x30 ? 'выключен' : 'убран'}`).join(', ');
    }
    tail = b.subarray(Math.max(0, b.length - 200));
  }
  return null;
}

/** Готовые сборки рядом с проектом: вес, подпись, нотаризация. Ничего не запускается. */
async function builds(folder: string): Promise<string | null> {
  const found: { path: string; at: number; size: number; app: boolean }[] = [];
  const go = async (dir: string, depth: number): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name);
      const app = e.isDirectory() && e.name.endsWith('.app');
      if (app || (e.isFile() && /\.(dmg|pkg|zip|exe|msi|AppImage)$/.test(e.name))) { const s = await stat(p); found.push({ path: p, at: s.mtimeMs, size: s.size, app }); } else if (e.isDirectory() && depth < 3 && !/^(node_modules|\.git|\.build|src|tests?)$/.test(e.name)) await go(p, depth + 1);
    }
  };
  for (const d of ['release', 'dist', 'build', 'out', 'desktop/app/release', 'desktop/app/dist']) await go(join(folder, d), 0);
  if (found.length === 0) return null;
  found.sort((a, b) => b.at - a.at);
  const parts = ['# Готовые сборки на этом Mac (новые сверху). Это не обязательно то, что скачивают пользователи'];
  for (const b of found.slice(0, 6)) {
    parts.push('', `## ${b.path.slice(folder.length + 1)} от ${new Date(b.at).toISOString().slice(0, 10)}${b.app ? '' : `, ${(b.size / 1e6).toFixed(1)} МБ`}`);
    if (process.platform !== 'darwin' || !/\.(app|dmg|pkg)$/.test(b.path)) continue;
    const [sign, gate] = await Promise.all([
      tryRun('/usr/bin/codesign', ['-dv', '--verbose=2', b.path], { timeoutMs: 60_000 }),
      tryRun('/usr/sbin/spctl', ['-a', '-vv', '-t', b.app ? 'exec' : 'open', ...(b.app ? [] : ['--context', 'context:primary-signature']), b.path], { timeoutMs: 120_000 }),
    ]);
    const lines = sign.stderr.split('\n').filter((l) => /^(Identifier|Authority|TeamIdentifier|Timestamp|Runtime|flags|CodeDirectory|Signature)/.test(l));
    parts.push(`codesign: ${lines.join('; ').slice(0, 600) || sign.stderr.slice(0, 200)}`, `spctl: ${gate.stderr.replaceAll(folder, '').trim().slice(0, 300)}`);
    if (b.app) { const f = await fuses(b.path); if (f) parts.push(`Предохранители Electron: ${f}`); }
  }
  return parts.join('\n');
}

const CHAT_DAYS = 90;
const CHAT_MAX = 70_000;

/**
 * Выписки из чатов Claude Code этих папок: только слова пользователя и ответы, без вывода команд и ключей.
 * Один файл — один день одного чата: по имени файла видно дату записи.
 */
async function chats(dir: string, o: { dirs: string[]; exclude: string }, now: number): Promise<string[]> {
  const root = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
  const files: { p: string; at: number }[] = [];
  for (const d of o.dirs) {
    const at = join(root, d.replace(/[^A-Za-z0-9]/g, '-'));
    for (const f of (await readdir(at).catch(() => [])).filter((n) => n.endsWith('.jsonl'))) { const s = await stat(join(at, f)); if (now - s.mtimeMs < CHAT_DAYS * DAY) files.push({ p: join(at, f), at: s.mtimeMs }); }
  }
  files.sort((a, b) => b.at - a.at);
  const out: string[] = [];
  let total = 0;
  for (const { p } of files.slice(0, 60)) {
    const days = new Map<string, string[]>();
    let quest = false;
    const rl = createInterface({ input: createReadStream(p, { encoding: 'utf8' }) });
    for await (const line of rl) {
      if (line.length > 400_000 || !/^.{0,4000}"type":"(user|assistant)"/s.test(line)) continue;
      let v: unknown;
      try { v = JSON.parse(line); } catch { continue; }
      if (!isObj(v) || v.isMeta === true || v.isSidechain === true || !isObj(v.message) || typeof v.timestamp !== 'string') continue;
      const c = v.message.content;
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(isObj).filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n') : '';
      if (text.includes(o.exclude)) { quest = true; break; }
      const clean = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
      if (!clean) continue;
      const day = v.timestamp.slice(0, 10);
      const list = days.get(day) ?? [];
      list.push(`${v.type === 'user' ? 'Пользователь' : 'Claude'}, ${v.timestamp.slice(11, 16)}:\n${hideSecrets(clean).slice(0, 3000)}`);
      days.set(day, list);
    }
    rl.close();
    // Чат, который делал задание, сам себя не подтверждает.
    if (quest) continue;
    const id = p.split('/').at(-1)!.slice(0, 8);
    for (const [day, list] of days) {
      if (total > 6_000_000) return out;
      const text = list.join('\n\n');
      const name = `chats/${day}-${id}.md`;
      await mkdir(join(dir, 'chats'), { recursive: true });
      await writeFile(join(dir, name), text.length > CHAT_MAX ? text.slice(-CHAT_MAX) : text);
      total += text.length;
      out.push(name);
    }
  }
  return out;
}

/** Кладёт в снимок папку с фактами: всё, чего исполнитель не может узнать чтением. */
export async function prepare(x: FactInput, o: PrepareOptions): Promise<Prepared> {
  const dir = join(x.dir, FACTS_DIR);
  await removeDir(dir);
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  const put = async (name: string, job: Promise<string | null>): Promise<void> => {
    const t = await job.catch((e: unknown) => `Не удалось собрать: ${e instanceof Error ? e.message : 'ошибка'}`);
    if (!t) return;
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), hideSecrets(t));
    files.push(`${FACTS_DIR}/${name}`);
  };
  const graph = async (): Promise<string | null> => {
    const code = await readCode(x);
    if (code.files.size === 0) return null;
    const size = new Map<string, number>();
    for (const [f, l] of code.files) size.set(partOf(f), (size.get(partOf(f)) ?? 0) + l.length);
    const js = [...code.files.keys()].some((f) => /\.[cm]?[jt]sx?$/.test(f));
    const loop = cycles(code);
    return `# Части программы (строк кода)\n\n${[...size].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([p, n]) => `- ${p}: ${n}`).join('\n')}\n\n${js ? `# Части, которые импортируют друг друга\n\n${loop.join('\n') || 'таких пар нет'}\n` : 'Круги между частями для этого языка не считались.\n'}`;
  };
  const [changes, talk] = await Promise.all([
    lastChanges(x),
    o.chats ? chats(dir, o.chats, x.now).catch(() => []) : Promise.resolve([]),
    ...Object.entries(o.notes ?? {}).map(([name, text]) => put(name, Promise.resolve(text))),
    put('git.md', history(x)),
    put('released.diff', released(x)),
    put('releases.md', releases(x, o.github)),
    put('github.md', automation(x, o.github)),
    put('site.md', site(x)),
    put('parts.md', graph()),
    ...(o.folder ? [put('builds.md', builds(o.folder))] : []),
    put('not-shown.md', Promise.resolve(x.left.length ? `# Файлы, которых нет в снимке: секреты, картинки, большие файлы\n\n${x.left.slice(0, 600).join('\n')}\n` : null)),
  ]);
  if (talk.length) files.push(`${FACTS_DIR}/chats/ — ${talk.length} выписок из чатов`);
  return { files, ...(changes.ui ? { lastUi: changes.ui } : {}), ...(changes.code ? { lastCode: changes.code } : {}) };
}
