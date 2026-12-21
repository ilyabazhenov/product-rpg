import { rm } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import { build } from 'esbuild';
import { build as vite } from 'vite';

await rm('dist', { recursive: true, force: true });
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], sourcemap: true, logLevel: 'warning', outExtension: { '.js': '.cjs' } };
await Promise.all([
  build({ ...node, entryPoints: { index: 'src/main/index.ts' }, outdir: 'dist/main' }),
  build({ ...node, entryPoints: { index: 'src/preload/index.ts' }, outdir: 'dist/preload' }),
  build({ ...node, entryPoints: { index: 'src/engine/index.ts' }, outdir: 'dist/engine' }),
  vite({ configFile: false, root: 'src/ui', base: './', plugins: [react()], logLevel: 'warn', build: { outDir: '../../dist/ui', emptyOutDir: true, modulePreload: false, assetsInlineLimit: 0, target: 'chrome146' } }),
]);
