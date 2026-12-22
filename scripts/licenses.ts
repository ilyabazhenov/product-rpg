import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Разрешают распространять в составе закрытой программы, если приложить их текст. Незнакомую решает человек, а не сборка. */
const FREE = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'Python-2.0', 'OFL-1.1', 'Zlib', 'Unlicense', 'CC0-1.0']);
const NAMED = /^(licen[sc]e|copying|notice)/i;

/** Папки библиотек, чьи файлы попали в сборку. Впереди пути бывает нулевой знак: так сборщик помечает свои обёртки. */
export const packagesOf = (files: readonly string[]): string[] =>
  [...new Set(files.flatMap((f) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(f.replace(/^\0/, ''))?.[0] ?? []))];

/** Некоторые авторы называют лицензию только в package.json. У MIT текст один для всех, меняется лишь имя. */
const mit = (who: string): string => `MIT License

Copyright (c) ${who}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Тексты лицензий всего, что вошло в программу. Нет текста или лицензия незнакома — сборка останавливается. */
export function licenses(files: readonly string[], root = '.'): string {
  const list = new Map<string, { license: string; texts: string[] }>();
  for (const p of packagesOf(files)) {
    const dir = p.startsWith('/') ? p : join(root, p);
    const { name, version, license, author } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: unknown; author?: string | { name?: string } };
    const id = `${name} ${version}`;
    if (list.has(id)) continue;
    if (typeof license !== 'string' || !FREE.has(license)) throw new Error(`Лицензию ${id} надо прочитать: ${JSON.stringify(license ?? null)}. Подходит для закрытой программы — добавьте её в FREE`);
    const texts = readdirSync(dir).filter((f) => NAMED.test(f)).sort().map((f) => readFileSync(join(dir, f), 'utf8').trim());
    // Почту автора в список не переписываем.
    const who = (typeof author === 'string' ? author : author?.name)?.replace(/\s*[<(].*$/, '');
    if (texts.length === 0 && license === 'MIT' && who) texts.push(mit(who));
    if (texts.length === 0) throw new Error(`У ${id} нет текста лицензии, а приложить его обязаны`);
    list.set(id, { license, texts });
  }
  if (list.size === 0 || !existsSync(join(root, 'node_modules'))) throw new Error('Не нашлось ни одной библиотеки: список лицензий был бы пустым');
  const all = [...list].sort(([a], [b]) => a.localeCompare(b, 'en'));
  const line = '='.repeat(72);
  return `Библиотеки в составе ProductRPG и их лицензии\nElectron и Chromium — рядом, в LICENSE.electron.txt и LICENSES.chromium.html\n\n${all.map(([id, l]) => `${id} — ${l.license}`).join('\n')}\n\n${all.map(([id, l]) => `${line}\n${id} — ${l.license}\n${line}\n\n${l.texts.join('\n\n')}\n`).join('\n')}`;
}
