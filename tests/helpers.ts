import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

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
  if (date) process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = date;
  try { g(dir, 'commit', '-q', '--allow-empty', '-m', msg); } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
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

/** Архив ZIP. `lie` — размер в оглавлении, если он должен врать. */
export const zip = (files: Record<string, string | Buffer>, o: { lie?: number } = {}): Buffer => {
  const body: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, t] of Object.entries(files)) {
    const raw = deflateRawSync(t);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(raw.length, 18); head.writeUInt32LE(o.lie ?? Buffer.byteLength(t), 22); head.writeUInt16LE(n.length, 26);
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE(8, 10); row.writeUInt32LE(raw.length, 20); row.writeUInt32LE(o.lie ?? Buffer.byteLength(t), 24); row.writeUInt16LE(n.length, 28); row.writeUInt32LE(at, 42);
    body.push(head, n, raw); list.push(row, n);
    at += 30 + n.length + raw.length;
  }
  const dir = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
};

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const rels = (list: string[]): string => `<Relationships>${list.join('')}</Relationships>`;
export interface Slide { title: string; text?: string[]; notes?: string; hidden?: boolean; link?: string; size?: number }
/** Настоящий по устройству `.pptx`: порядок слайдов, скрытые, заметки, ссылки. */
export const pptx = (slides: Slide[], more: Record<string, string | Buffer> = {}): Buffer => {
  const p = (t: string, x: Slide): string => `<a:p><a:r><a:rPr${x.size ? ` sz="${x.size * 100}"` : ''}>${x.link ? '<a:hlinkClick r:id="rId9"/>' : ''}</a:rPr><a:t>${xml(t)}</a:t></a:r></a:p>`;
  const files: Record<string, string | Buffer> = {
    'ppt/presentation.xml': `<?xml version="1.0"?><p:presentation><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(slides.map((_, i) => `<Relationship Id="rId${i + 1}" Type="x/slide" Target="slides/slide${i + 1}.xml"/>`)),
  };
  slides.forEach((x, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = `<p:sld${x.hidden ? ' show="0"' : ''}><p:cSld><p:sp><p:nvPr><p:ph type="title"/></p:nvPr><p:txBody>${p(x.title, {} as Slide)}</p:txBody></p:sp><p:sp><p:txBody>${(x.text ?? []).map((t) => p(t, x)).join('')}</p:txBody></p:sp></p:cSld></p:sld>`;
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels([
      ...(x.notes ? [`<Relationship Id="rId1" Type="x/notesSlide" Target="../notesSlides/notesSlide${i + 1}.xml"/>`] : []),
      ...(x.link ? [`<Relationship Id="rId9" Type="x/hyperlink" Target="${x.link}" TargetMode="External"/>`] : []),
    ]);
    if (x.notes) files[`ppt/notesSlides/notesSlide${i + 1}.xml`] = `<p:notes><p:sp><p:txBody>${p(x.notes, {} as Slide)}</p:txBody></p:sp></p:notes>`;
  });
  return zip({ ...files, ...more });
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
