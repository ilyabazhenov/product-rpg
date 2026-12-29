/** Общее у проб на настоящей модели: копия ProductRPG с посаженными местами, герой для неё и ключ. Сам ничего не запускает. */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { Hero } from '../src/contract/state.ts';
import type { Flaw } from '../src/core/types.ts';
import { createGit } from '../src/platform/git.ts';
import { run } from '../src/platform/process.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { listModels } from '../src/runners/apiWire.ts';
import { RunnerError } from '../src/runners/types.ts';
import { createGithub } from '../src/sources/github.ts';

export const ROOT = resolve(import.meta.dirname, '..');

/** Посаженное место: что заменить в файле и слово, по которому узнаём её в цитате модели. */
export interface Hole { name: string; file: string; mark: RegExp; edits: [string, string][] }
export const hits = (h: Hole, f: Flaw): boolean => f.file === h.file && h.mark.test(f.quote);

const KEEPER = 'productrpg-try';
/** Похоже ли на ключ. Непохожее никуда не отправляем: вместо ключа могли ввести пароль. */
const KEY = /^[\w.:/+=~-]{16,}$/;

/** Ввод с клавиатуры: на экране его нет. */
async function typed(host: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Ключ спрашиваем в терминале: запустите команду в нём сами');
  process.stdout.write(`Вставьте ключ API для ${host} и нажмите Enter. Это не пароль от Mac; на экране ключ не появится: `);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  try {
    return await new Promise<string>((ok, fail) => {
      let key = '';
      const take = (chunk: string): void => {
        // Терминал может обернуть вставленное своими метками.
        for (const c of chunk.replaceAll('\u001b[200~', '').replaceAll('\u001b[201~', '')) {
          if (c === '\r' || c === '\n') { process.stdin.off('data', take); ok(key.trim()); return; }
          if (c === '\u0003') { process.stdin.off('data', take); fail(new Error('Остановлено')); return; }
          key = c === '\u007f' ? key.slice(0, -1) : key + c;
        }
      };
      process.stdin.on('data', take);
      process.stdin.resume();
    });
  } finally { process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); }
}

/** Записать в Связку ключей. Ключ идёт через ввод программы: в списке процессов его не видно. */
async function keep(host: string, key: string): Promise<boolean> {
  const r = await run('/usr/bin/security', ['-i'], { stdin: `add-generic-password -U -s ${KEEPER} -a ${host} -w "${key}"\n`, timeoutMs: 60_000 });
  return r.code === 0 && (await kept(host)) === key;
}
async function kept(host: string): Promise<string> {
  const r = await run('/usr/bin/security', ['find-generic-password', '-s', KEEPER, '-a', host, '-w'], { timeoutMs: 60_000 });
  return r.code === 0 ? r.stdout.trim() : '';
}

/**
 * Ключ, который сервис принял, и модель, которая у него есть. Берём из Связки ключей Mac, а нет или не подошёл — спрашиваем и принятый сохраняем туда же.
 * Запись ищем по адресу сервиса: с другим `--url` чужой ключ не уйдёт. Сам ключ не показываем, только его длину.
 */
export async function readyKey(url: string, model: string, signal: AbortSignal): Promise<string> {
  const { host } = new URL(url);
  const saved = await kept(host);
  for (let n = 0; n < 4; n += 1) {
    const key = n === 0 ? saved : await typed(host);
    if (n === 0 && !key) continue;
    const from = n === 0 ? 'В Связке ключей' : 'Введено';
    if (!KEY.test(key)) { console.log(`${from} не ключ (знаков: ${key.length}). Никуда его не отправляю.`); continue; }
    let models;
    try { models = await listModels({ name: host, url, key }, signal); } catch (e) {
      if (!(e instanceof RunnerError) || e.kind !== 'login') throw e;
      console.log(`${host} не принял ключ (${n === 0 ? 'из Связки ключей' : 'введённый'}, знаков: ${key.length}).`);
      continue;
    }
    if (n === 0) console.log(`Ключ для ${host} взят из Связки ключей (${KEEPER}).`);
    else console.log(await keep(host, key) ? 'Ключ принят и сохранён в Связке ключей: больше не спрошу.' : 'Ключ принят, но в Связку ключей не записался: в следующий раз спрошу снова.');
    if (models && models.length > 0 && !models.some((m) => m.id === model)) throw new Error(`У ${host} нет модели ${model}. Есть: ${models.slice(0, 12).map((m) => m.id).join(', ')}. Назовите её через --model`);
    return key;
  }
  throw new Error('Ключ так и не подошёл. Проверьте его на сайте сервиса и запустите снова');
}

const programs = createPrograms();
const git = createGit(programs);
export const ground = (dataDir: string) => ({ git, github: createGithub(programs, git), dataDir });
export const hero = (path: string): Hero => ({
  version: 1, id: 'try', name: basename(path), about: '', type: 'app', stage: 'all', off: [], beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path, remote: null }], createdAt: new Date().toISOString(),
  answers: {}, summaries: {}, unreleased: false, assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: false,
  testCommand: null, testConsent: null, testInstall: null, usage: null, left: null,
});

/** Копия нынешнего состояния папки, в которой испорчены названные места. Скрипты проб в неё не кладём: в них ответы. */
export async function plant(to: string, holes: readonly Hole[]): Promise<void> {
  const list = (await git.text(ROOT, ['ls-files', '-co', '--exclude-standard', '-z']))!.split('\0').filter((f) => f && !/^scripts\/[\w-]+-try\.ts$/.test(f));
  for (const f of list) { await mkdir(dirname(join(to, f)), { recursive: true }); await copyFile(join(ROOT, f), join(to, f)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; }); }
  for (const h of holes) {
    let text = await readFile(join(to, h.file), 'utf8');
    for (const [a, b] of h.edits) {
      if (text.split(a).length !== 2) throw new Error(`Код изменился, «${h.name}» в ${h.file} не внести: поправьте замену в скрипте пробы`);
      text = text.replace(a, () => b);
    }
    await writeFile(join(to, h.file), text);
  }
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=try', '-c', 'user.email=try@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'copy']]) {
    const r = await run('git', ['-C', to, ...args]);
    if (r.code !== 0) throw new Error(`git ${args.at(-1)}: ${r.stderr.slice(0, 200)}`);
  }
}
