import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Все временные папки одного файла проверок лежат в общей и удаляются вместе с ней: иначе системная папка разрастается до десятков тысяч. */
let root = '';
export const tmp = (): string => {
  root ||= realpathSync(mkdtempSync(join(tmpdir(), 'prpg-test-')));
  return mkdtempSync(join(root, 'd-'));
};
/** Зовёт `tests/cleanup.ts` после каждого файла. Здесь vitest не подключаем: этот файл нужен и `scripts/shots.ts`. */
export const dropTmp = (): void => {
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  root = '';
};
export const put = (root: string, files: Record<string, string | Buffer>): void => {
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), t); }
};
/** Настоящий git вместо обёртки Xcode, почти вдвое быстрее. Путь находит `vitest.config.ts`. */
export const GIT = process.env.PRPG_GIT || 'git';
export const g = (dir: string, ...args: string[]): string =>
  execFileSync(GIT, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const commit = (dir: string, files: Record<string, string | Buffer>, msg = 'c', date?: string): string => {
  put(dir, files);
  g(dir, 'add', '-A');
  // Дату мог закрепить сам тест: возвращаем прежнюю, иначе следующий коммит получит нынешнюю.
  const was = { GIT_COMMITTER_DATE: process.env.GIT_COMMITTER_DATE, GIT_AUTHOR_DATE: process.env.GIT_AUTHOR_DATE };
  if (date) process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = date;
  try { g(dir, 'commit', '-q', '--allow-empty', '-m', msg); } finally { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return g(dir, 'rev-parse', 'HEAD');
};
export const repo = (files: Record<string, string | Buffer> = { 'a.ts': 'const a = 1;\n' }): string => {
  const d = tmp();
  g(d, 'init', '-q', '-b', 'main');
  commit(d, files);
  return d;
};
/** Подставная программа: сценарий на sh. */
export const program = (dir: string, name: string, body: string): void => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, name), 0o755);
};

/** Архив Electron: заголовок с размерами и списком файлов, потом сами файлы подряд. */
export const asar = (files: Record<string, string>): Buffer => {
  const tree: { files: Record<string, unknown> } = { files: {} };
  let at = 0;
  for (const [f, t] of Object.entries(files)) {
    const path = f.split('/');
    let dir = tree.files;
    for (const p of path.slice(0, -1)) dir = ((dir[p] ??= { files: {} }) as { files: Record<string, unknown> }).files;
    dir[path.at(-1)!] = { size: Buffer.byteLength(t), offset: String(at) };
    at += Buffer.byteLength(t);
  }
  const json = Buffer.from(JSON.stringify(tree));
  const pad = Buffer.alloc((4 - (json.length % 4)) % 4);
  const n = (v: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  return Buffer.concat([n(4), n(json.length + pad.length + 8), n(json.length + pad.length + 4), n(json.length), json, pad, ...Object.values(files).map((t) => Buffer.from(t))]);
};

/** Папка героя с закрытым файлом и ссылкой наружу: чужое и секрет видеть нельзя. */
export const box = (): string => { const root = tmp(); put(root, { 'hero/src/a.ts': 'const visible = "МОЖНО-ЧИТАТЬ";\nconst two = 22;\n', 'hero/README.md': '# Демо\n', 'hero/.env': 'KEY=СЕКРЕТ-ENV\n', 'other/secret.txt': 'ЧУЖОЙ-ФАЙЛ\n' }); symlinkSync(join(root, 'other/secret.txt'), join(root, 'hero/link.txt')); return root; };
