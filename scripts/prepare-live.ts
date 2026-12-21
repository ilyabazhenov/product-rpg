/** Посмотреть, что получит исполнитель. Проект только читается. npx vite-node scripts/prepare-live.ts -- <папка> <owner/repo,…> */
import { tmpdir } from 'node:os';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { prepare } from '../src/facts/prepared.ts';
import { removeDir } from '../src/platform/files.ts';
import { createGit } from '../src/platform/git.ts';
import { getJson } from '../src/platform/net.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { createGithub } from '../src/sources/github.ts';
import { snapshotCommit } from '../src/sources/repo.ts';

const [name = '', github = ''] = process.argv.slice(2).filter((a) => a !== '--');
if (!name) throw new Error('Назовите папку проекта');
const programs = createPrograms();
const git = createGit(programs);
const gh = createGithub(programs, git);
const dir = resolve(name);
const tmp = await mkdtemp(join(tmpdir(), 'prpg-prep-'));
const t = Date.now();
const s = await snapshotCommit(git, { dir, git: true, ref: 'HEAD' }, join(tmp, 's'));
const r = await prepare({ git, repo: { dir, ref: 'HEAD' }, dir: s.dir, files: s.files, left: s.left, net: { json: (u, b) => getJson(u, b === undefined ? {} : { body: b }), github: (p) => gh.read(p) }, now: Date.now() }, { folder: dir, github: github.split(',').filter(Boolean), chats: { dirs: [dir], exclude: 'Задание ProductRPG' } });
console.log(`${((Date.now() - t) / 1000).toFixed(1)} с`, r);
for (const f of await readdir(join(s.dir, 'facts'))) if (f.endsWith('.md')) console.log(`\n----- ${f}\n${(await readFile(join(s.dir, 'facts', f), 'utf8')).slice(0, 900)}`);
await removeDir(tmp);
