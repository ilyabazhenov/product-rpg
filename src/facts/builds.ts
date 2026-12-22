import { createReadStream } from 'node:fs';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { inside } from '../platform/files.ts';
import { lookInside } from '../platform/image.ts';
import type { Git } from '../platform/git.ts';
import { tryRun } from '../platform/process.ts';

const FUSE = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const FUSES = ['runAsNode', 'cookieEncryption', 'nodeOptions', 'nodeCliInspect', 'asarIntegrity', 'onlyLoadAppFromAsar', 'loadBrowserProcessSpecificV8Snapshot', 'grantFileProtocolExtraPrivileges'];

/** Предохранители Electron в готовой сборке: открыты ли отладочные входы. */
async function fuses(app: string, signal?: AbortSignal): Promise<string | null> {
  // Сборка могла приехать с чужим проектом: ссылка наружу или на устройство читалась бы вечно.
  const bin = await inside(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework');
  if (!bin || !(await lstat(bin)).isFile()) return null;
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(bin, { highWaterMark: 4 << 20, ...(signal ? { signal } : {}) })) {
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

/** Что система скажет о программе или установщике: подпись, нотаризация, отладочные входы. */
async function signature(path: string, hide: string, signal?: AbortSignal): Promise<string[]> {
  const app = path.endsWith('.app');
  const more = signal ? { signal } : {};
  const [sign, gate] = await Promise.all([
    tryRun('/usr/bin/codesign', ['-dv', '--verbose=2', path], { timeoutMs: 60_000, ...more }),
    tryRun('/usr/sbin/spctl', ['-a', '-vv', '-t', app ? 'exec' : 'install', path], { timeoutMs: 120_000, ...more }),
  ]);
  const lines = sign.stderr.split('\n').filter((l) => /^(Identifier|Authority|TeamIdentifier|Timestamp|Runtime|flags|CodeDirectory|Signature)/.test(l));
  const out = [`codesign: ${lines.join('; ').slice(0, 600) || sign.stderr.replaceAll(hide, '').trim().slice(0, 200)}`, `spctl: ${gate.stderr.replaceAll(hide, '').trim().slice(0, 300)}`];
  const f = app ? await fuses(path, signal) : null;
  if (f) out.push(`Предохранители Electron: ${f}`);
  return out;
}

/** Программы внутри образа: пользователь ставит их, а не сам образ. */
async function insideImage(path: string, signal?: AbortSignal): Promise<string[]> {
  const got = await lookInside(path, async (dir) => {
    const out: string[] = [];
    for (const e of (await readdir(dir, { withFileTypes: true })).filter((x) => x.isDirectory() && x.name.endsWith('.app')).slice(0, 2)) {
      const app = join(dir, e.name);
      const v = await tryRun('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist')], { timeoutMs: 20_000 });
      out.push(`Внутри образа: ${e.name}${v.code === 0 ? `, версия ${v.stdout.trim()}` : ''}. Это её ставит пользователь`, ...await signature(app, dir, signal));
    }
    return out.length > 0 ? out : ['Программы внутри образа нет'];
  }, signal);
  return got ?? ['Заглянуть внутрь образа не удалось: он уже открыт, зашифрован или просит принять лицензию. О подписи программы внутри судить не по чему'];
}

/**
 * Образ собран здесь, а не приехал вместе с кодом: git этого же проекта прямо называет его незакоммиченным.
 * Чужую файловую систему без этого не открываем. Регистр не важен: диск Mac его не различает, а git различает.
 */
async function ownImage(folder: string, path: string, git: Git): Promise<boolean> {
  const [top, near] = await Promise.all([folder, dirname(path)].map((d) => git.text(d, ['rev-parse', '--show-toplevel'])));
  // Подмодуль или вложенный репозиторий — тоже чужое.
  if (!top || top !== near) return false;
  const name = relative(folder, path);
  const listed = (await git.text(folder, ['ls-files', '-z', '-t', '-c', '-o', '--', `:(icase,literal)${name}`]))?.split('\0').filter(Boolean) ?? [];
  const same = (s: string): string => s.normalize('NFC').toLowerCase();
  return listed.length > 0 && listed.every((l) => l.startsWith('? ') && same(l.slice(2)) === same(name));
}

interface Build { path: string; at: number; size: number; app: boolean }
const PLACES = ['release', 'dist', 'build', 'out', 'desktop/app/release', 'desktop/app/dist'];

/** Готовые сборки рядом с проектом, новые сверху. */
export async function buildsIn(project: string): Promise<{ folder: string; found: Build[] }> {
  const folder = await realpath(project).catch(() => project);
  const found: Build[] = [];
  const go = async (dir: string, depth: number): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name);
      const app = e.isDirectory() && e.name.endsWith('.app');
      if (app || (e.isFile() && /\.(dmg|pkg|zip|exe|msi|AppImage)$/.test(e.name))) { const s = await stat(p); found.push({ path: p, at: s.mtimeMs, size: s.size, app }); } else if (e.isDirectory() && depth < 3 && !/^(node_modules|\.git|\.build|src|tests?)$/.test(e.name)) await go(p, depth + 1);
    }
  };
  for (const d of PLACES) {
    // Папка-ссылка увела бы за пределы проекта: например, в чужие загрузки.
    const at = await inside(folder, d);
    if (at && relative(folder, at).toLowerCase() === d) await go(at, 0);
  }
  return { folder, found: found.sort((a, b) => b.at - a.at) };
}

/** Папки готовой веб-сборки: в них лежит `index.html`. Серверную часть пользователь не получает. */
export async function sitesIn(project: string): Promise<string[]> {
  const folder = await realpath(project).catch(() => project);
  const out: string[] = [];
  for (const d of [...PLACES, 'dist/client', 'dist/public', 'build/client', '.output/public']) {
    const at = await inside(folder, d);
    if (at && relative(folder, at).toLowerCase() === d && await inside(at, 'index.html') && !out.some((o) => at.startsWith(`${o}/`))) out.push(at);
  }
  return out;
}

/** Готовые сборки рядом с проектом: вес, подпись, нотаризация. Ничего не запускается. */
export async function builds(project: string, git: Git, signal?: AbortSignal): Promise<string | null> {
  const { folder, found } = await buildsIn(project);
  if (found.length === 0) return null;
  const parts = ['# Готовые сборки на этом Mac (новые сверху). Это не обязательно то, что скачивают пользователи: программа .app рядом с проектом может быть пробной сборкой'];
  const list = found.slice(0, 6);
  const newest = list.find((b) => b.path.endsWith('.dmg'));
  for (const b of list) {
    parts.push('', `## ${b.path.slice(folder.length + 1)} от ${new Date(b.at).toISOString().slice(0, 10)}${b.app ? '' : `, ${(b.size / 1e6).toFixed(1)} МБ`}`);
    if (process.platform !== 'darwin') continue;
    // Сам образ подписывать необязательно: система проверяет программу внутри.
    if (b === newest && !(await ownImage(folder, b.path, git))) parts.push('Внутрь образа не заглядывали: он лежит в git или не видно, что собран здесь. О подписи программы внутри судить не по чему');
    else if (b === newest) parts.push(...await insideImage(b.path, signal));
    else if (b.path.endsWith('.dmg')) parts.push(`Внутрь не заглядывали: проверен только самый новый образ, ${basename(newest!.path)}`);
    else if (/\.(app|pkg)$/.test(b.path)) parts.push(...await signature(b.path, folder, signal));
  }
  return parts.join('\n');
}
