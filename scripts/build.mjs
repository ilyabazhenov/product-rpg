import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'esbuild';
import { build as vite } from 'vite';
import { offline } from '../src/mcp/protocol.ts';
import { licenses } from './licenses.ts';

await rm('dist', { recursive: true, force: true });
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], sourcemap: true, metafile: true, logLevel: 'warning', outExtension: { '.js': '.cjs' } };

/** Программа, которую запускают агенты, и ответы, которые она даёт без приложения. Версия macOS — та же, что обещает README. */
async function agents() {
  await mkdir('dist/agents', { recursive: true });
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  await writeFile('dist/agents/mcp.json', JSON.stringify(offline(version)));
  if (process.platform === 'darwin') execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', 'arm64-apple-macos13.0', 'native/productrpg-mcp.swift', '-o', 'dist/agents/productrpg-mcp'], { stdio: 'inherit' });
}

/** Из чего собрано окно: стили и шрифты в готовых файлах уже не узнать. */
const seen = new Set();
const watch = { name: 'licenses', generateBundle(_, files) { for (const id of this.getModuleIds()) seen.add(id); for (const f of Object.values(files)) if (f.type === 'asset') for (const n of f.originalFileNames) seen.add(resolve('src/ui', n)); } };

const [, ...made] = await Promise.all([
  agents(),
  build({ ...node, entryPoints: { index: 'src/main/index.ts' }, outdir: 'dist/main' }),
  build({ ...node, entryPoints: { index: 'src/preload/index.ts' }, outdir: 'dist/preload' }),
  build({ ...node, entryPoints: { index: 'src/engine/index.ts' }, outdir: 'dist/engine' }),
  vite({ configFile: false, root: 'src/ui', base: './', plugins: [react(), watch], logLevel: 'warn', build: { outDir: '../../dist/ui', emptyOutDir: true, modulePreload: false, assetsInlineLimit: 0, target: 'chrome156' } }),
]);

const inputs = made.flatMap((r) => ('metafile' in r ? Object.keys(r.metafile.inputs) : []));
await writeFile('dist/licenses.txt', licenses([...inputs, ...seen]));
