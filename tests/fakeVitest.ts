import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { program, put, tmp } from './helpers.ts';

/** Наша замена vitest: те же команды и тот же вид вывода, но без сборщика и лишних процессов. Тесты образца выполняются по-настоящему: TypeScript понимает сам Node. */
const API = `const list = [];
export const it = (name, run) => { list.push({ name, run }); };
export const take = () => list.splice(0);
export const expect = (got) => ({ toBe(want) { if (!Object.is(got, want)) throw new Error(\`expected \${got} to be \${want}\`); } });
`;
const TYPES = `export declare const it: (name: string, run: () => unknown) => void;
export declare const expect: (got: unknown) => { toBe(want: unknown): void };
`;
const RUN = `import { globSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { take } from './index.js';
if (!['run', 'related'].includes(process.argv[2])) { console.error('Замена vitest не знает команду ' + process.argv[2]); process.exit(2); }
let passed = 0; let failed = 0;
for (const f of globSync('src/**/*.test.ts').sort()) {
  await import(pathToFileURL(resolve(f)).href);
  for (const t of take()) try { await t.run(); passed += 1; } catch (e) { failed += 1; console.log(\` FAIL  \${f} > \${t.name}\\nAssertionError: \${e.message}\`); }
}
console.log(\`      Tests  \${failed ? \`\${failed} failed | \` : ''}\${passed} passed (\${passed + failed})\`);
process.exit(failed || passed + failed === 0 ? 1 : 0);
`;

/** Папка `node_modules` для образца: замена vitest и настоящий компилятор TypeScript. Настоящий vitest проверяют `trial.test.ts` и круг в окне. */
export function library(): string {
  const dir = tmp();
  put(dir, { 'vitest/package.json': '{"name":"vitest","type":"module","exports":{"types":"./index.d.ts","default":"./index.js"}}', 'vitest/index.js': API, 'vitest/index.d.ts': TYPES, 'vitest/run.mjs': RUN });
  mkdirSync(join(dir, '.bin'));
  program(join(dir, '.bin'), 'vitest', `exec node '${join(dir, 'vitest/run.mjs')}' "$@"`);
  symlinkSync(realpathSync(resolve('node_modules/.bin/tsc')), join(dir, '.bin/tsc'));
  return dir;
}
