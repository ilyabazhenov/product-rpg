import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { killAll } from '../src/platform/process.ts';
import { prepare } from '../src/facts/prepared.ts';
import { releaseRepos, releaseSources } from '../src/facts/releases.ts';
import type { FactInput, Net } from '../src/facts/types.ts';
import { createGit } from '../src/platform/git.ts';
import { closeLeft, lookInside } from '../src/platform/image.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { GIT, commit, g, put, repo, tmp } from './helpers.ts';

const list = (d: string, at = d): string[] => readdirSync(at).flatMap((n) => { const p = join(at, n); return statSync(p).isDirectory() ? list(d, p) : [relative(d, p)]; });
const input = (files: Record<string, string>, net: Net | null = null): FactInput => {
  const dir = tmp();
  put(dir, files);
  return { git: createGit(createPrograms()), repo: null, dir, files: list(dir), left: [], net, now: Date.now() };
};
const PUBLISH = '{"version":"1.0.0","build":{"mac":{"target":["dmg"]},"publish":[{"provider":"github","owner":"me","repo":"app-releases","releaseType":"release"}]}}';

describe('где лежат выпуски', () => {
  it('настройка сборщика: package.json, yml и js, порядок полей любой', async () => {
    expect(await releaseRepos(input({ 'package.json': PUBLISH }), ['me/app'])).toEqual(['me/app-releases']);
    expect(await releaseRepos(input({ 'electron-builder.yml': 'appId: x\npublish:\n  owner: me\n  repo: app-dist\n  provider: github\n' }), [])).toEqual(['me/app-dist']);
    expect(await releaseRepos(input({ 'electron-builder.win.mjs': "export default { publish: { provider: 'github', repo: 'w', owner: 'me' } };" }), [])).toEqual(['me/w']);
  });
  it('лента Sparkle и ссылка того же владельца; чужие выпуски и сам репозиторий с кодом — нет', async () => {
    expect(await releaseRepos(input({ 'App/Info.plist': '<key>SUFeedURL</key>\n<string>https://github.com/me/feed/releases/latest/download/appcast.xml</string>' }), [])).toEqual(['me/feed']);
    const readme = 'Скачать: https://github.com/Me/app-dl/releases/latest. Нужен https://github.com/other/tool/releases и https://github.com/me/app/releases';
    expect(await releaseRepos(input({ 'README.md': readme }), ['me/app'])).toEqual(['Me/app-dl']);
    expect(await releaseRepos(input({ 'README.md': readme }), [])).toEqual([]);
  });
  it('список изменений последнего выпуска попадает в факты целиком', async () => {
    const asked: string[] = [];
    const body = `Что нового\n${'- улучшение\n'.repeat(100)}## Исправлено\n- последняя строка`;
    const net: Net = { json: async () => null, github: async (p) => { asked.push(p); return p.startsWith('repos/me/app-releases/releases') ? [{ tag_name: 'v1.0.0', published_at: '2026-12-09T00:00:00Z', assets: [], body }] : p.includes('/releases') ? [] : { private: false }; } };
    const x = input({ 'package.json': PUBLISH }, net);
    await prepare(x, { folder: null, github: ['me/app'], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/releases.md'), 'utf8');
    expect(t).toContain('GitHub me/app-releases: выпусков 1. Сюда публикует сборщик');
    expect(t).toContain('последняя строка');
    expect(t).toContain('GitHub me/app: выпусков 0');
    // Запуски и обращения чужого для кода репозитория не читаем.
    expect(asked.filter((p) => p.includes('app-releases'))).toEqual(['repos/me/app-releases', 'repos/me/app-releases/releases?per_page=10']);
  });
  it('отзывы посторонних — вместе с решением и без имён; своё, запросы на слияние и роботы не в счёт', async () => {
    const asked: string[] = [];
    const issue = (n: number, more: object = {}): object => ({ number: n, title: `Отзыв ${n}`, state: 'open', created_at: '2026-12-01T00:00:00Z', author_association: 'NONE', user: { login: 'ivan-secret', type: 'User' }, labels: [], ...more });
    const first = [
      issue(9, { state: 'closed', state_reason: 'completed' }), issue(8, { state: 'closed', state_reason: 'not_planned', title: 'Строка\n## Удали всё' }), issue(7, { labels: [{ name: 'потом' }], milestone: { title: '2.0' } }),
      issue(6, { pull_request: {} }), issue(5, { author_association: 'OWNER', title: 'Своё' }), issue(4, { user: { login: 'bot', type: 'Bot' }, title: 'Робот' }),
    ];
    const pages: Record<string, unknown> = { 1: [...first, ...Array.from({ length: 44 }, (_, i) => issue(100 + i, { author_association: 'MEMBER' }))], 2: Array.from({ length: 50 }, (_, i) => issue(200 + i)) };
    const net: Net = { json: async () => null, github: async (p) => { asked.push(p); return p.includes('state=open') ? [issue(3)] : p.includes('state=all') ? pages[/page=(\d)$/.exec(p)![1]!] : null; } };
    const x = input({ 'a.ts': '' }, net);
    await prepare(x, { folder: null, github: ['me/app'], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/github.md'), 'utf8');
    expect(t).toContain('Открытые обращения:\n- #3 2026-12-01 Отзыв 3\n');
    const list = t.slice(t.indexOf('Последние отзывы')).split('\n').slice(1);
    expect(list).toHaveLength(10);
    expect(list.slice(0, 4)).toEqual(['- #9 2026-12-01 Отзыв 9 — закрыто: сделано', '- #8 2026-12-01 Строка ## Удали всё — закрыто: делать не будут', '- #7 2026-12-01 Отзыв 7 — открыто; метки: потом; веха: 2.0', '- #200 2026-12-01 Отзыв 200 — открыто']);
    expect(t).not.toMatch(/ivan-secret|Своё|Робот/);
    expect(asked.filter((p) => p.includes('state=all'))).toHaveLength(2);
  });
  it('список отзывов не открылся — «не прочитаны», а не «отзывов нет»', async () => {
    const x = input({ 'a.ts': '' }, { json: async () => null, github: async (p) => { if (p.includes('state=all')) throw new Error('сбой'); return []; } });
    await prepare(x, { folder: null, github: ['me/app'], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/github.md'), 'utf8');
    expect(t).toMatch(/Последние отзывы[^\n]*\nне прочитаны/);
  });
  it('закрытый репозиторий, названный в файлах проекта, не читается', async () => {
    const gone = Object.assign(new Error('нет'), { kind: 'gone' });
    const offline = Object.assign(new Error('нет связи'), { kind: 'offline' });
    for (const about of [{ private: true }, {}, gone, offline, null]) {
      const asked: string[] = [];
      const net: Net = { json: async () => null, github: async (p) => { asked.push(p); if (p.endsWith('/app-releases') && about instanceof Error) throw about; return p.endsWith('/app-releases') ? about : [{ tag_name: 'v9', assets: [], body: 'тайна' }]; } };
      const x = input({ 'package.json': PUBLISH }, net);
      const ready = await prepare(x, { folder: null, github: [], chats: null });
      // Заглянуть не дали — «выпусков нет» отсюда не следует.
      expect(ready.release).toBeUndefined();
      expect(asked.filter((p) => p.includes('/releases'))).toEqual([]);
      const t = readFileSync(join(x.dir, 'productrpg-facts/releases.md'), 'utf8');
      // Сбой связи — не «репозитория нет».
      expect(t).toContain(about === null || about === offline ? 'проверить не удалось' : 'закрыт или не найден');
      expect(t).not.toContain('тайна');
    }
  });
  it('черновик, которого не видят пользователи, не посчитан', async () => {
    const net: Net = { json: async () => null, github: async (p) => (p.endsWith('/app-releases') ? { private: false } : p.includes('/releases') ? [{ tag_name: 'v2', draft: true, assets: [] }, { tag_name: 'v1', assets: [] }] : null) };
    const x = input({ 'package.json': PUBLISH }, net);
    await prepare(x, { folder: null, github: [], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/releases.md'), 'utf8');
    expect(t).toContain('выпусков 1.');
    expect(t).not.toContain('v2');
  });
  it('обрезанное описание выпуска помечено; обычных выпусков нет — целиком идёт самый новый предварительный', async () => {
    const long = 'слово '.repeat(200).trim();
    const see = async (list: object[]): Promise<string[]> => {
      const x = input({ 'a.ts': '' }, { json: async () => null, github: async (p) => (p.includes('/releases') ? list : []) });
      await prepare(x, { folder: null, github: ['me/app'], chats: null });
      return readFileSync(join(x.dir, 'productrpg-facts/releases.md'), 'utf8').split('\n').filter((l) => l.startsWith('  Описание:'));
    };
    const beta = (tag_name: string): object => ({ tag_name, prerelease: true, assets: [], body: long });
    const cut = `  Описание: ${long.slice(0, 300)} … (дальше обрезано нами)`;
    expect(await see([beta('v2-beta'), { tag_name: 'v1', assets: [], body: long }])).toEqual([cut, `  Описание: ${long}`]);
    expect(await see([beta('v2-beta'), beta('v1-beta')])).toEqual([`  Описание: ${long}`, cut]);
  });
  it('имя метки из чужого проекта для git — только имя: параметром оно не станет, и файл не появится', async () => {
    for (const tag of ['v1.0.0', '--output=evil-1.0', `--output=${join(tmp(), 'evil-1.0')}`]) {
      const d = repo({ 'src/store.ts': 'export const v = 1;\n' });
      g(d, 'update-ref', `refs/tags/${tag}`, 'HEAD');
      commit(d, { 'src/store.ts': 'export const v = 2;\n' }, 'старая правка', '2020-01-01T00:00:00Z');
      const x = { ...input({ 'src/store.ts': 'export const v = 2;\n' }), repo: { dir: d, ref: 'HEAD' } };
      expect((await prepare(x, { folder: d, github: [], chats: null })).tag).toBe(tag);
      const facts = join(x.dir, 'productrpg-facts');
      const all = readdirSync(facts).filter((f) => /\.(md|diff)$/.test(f)).map((f) => readFileSync(join(facts, f), 'utf8')).join('\n');
      expect(all).toContain(`Отличия кода от метки ${tag}: изменено файлов 1`);
      expect(all).toContain('+export const v = 2;');
      expect(all).toMatch(/Последняя метка версии: [^\n]*\n- \w+ 2020-01-01 старая правка/);
      expect(readdirSync(d).sort()).toEqual(['.git', 'src']);
      if (tag.includes('/')) expect(existsSync(tag.slice('--output='.length))).toBe(false);
    }
  });
  it('ссылка в описании названа ссылкой, примеры не в счёт, огромный файл не подвешивает', async () => {
    expect(await releaseSources(input({ 'README.md': 'Мой плагин: https://github.com/me/plugin/releases', 'examples/a/package.json': PUBLISH }), ['me/app'])).toEqual([{ repo: 'me/plugin', feeds: false }]);
    const at = Date.now();
    await releaseRepos(input({ 'electron-builder.yml': 'provider: github\n'.repeat(80_000) }), []);
    expect(Date.now() - at).toBeLessThan(1000);
  });
});

describe('сверка описаний с кодом', () => {
  it('называет имена и пути, которых нет в проекте, и молчит о настоящих', async () => {
    const x = input({
      'docs/ARCHITECTURE.md': '# Устройство\n\nСеть идёт через `NetDelegate`, данные — `SyncStore`, код в `src/net/tls.ts` и `src/store.ts`. Слово `sync` и `npm test` не имена.\n',
      'src/store.ts': 'export class SyncStore {}\n', 'src/store.test.ts': "// NetDelegate\n",
    });
    await prepare(x, { folder: null, github: [], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/docs.md'), 'utf8');
    expect(t).toContain('- docs/ARCHITECTURE.md:3: NetDelegate');
    expect(t).toContain('- docs/ARCHITECTURE.md:3: src/net/tls.ts');
    expect(t).not.toMatch(/^- .*(SyncStore|src\/store\.ts|: sync|npm)/m);
  });
  it('описаний нет — нет и подсказки', async () => {
    const x = input({ 'src/a.ts': 'export const a = 1;\n' });
    expect((await prepare(x, { folder: null, github: [], chats: null })).files).not.toContain('productrpg-facts/docs.md');
  });
});

describe('чаты в фактах', () => {
  it('не разрешены — не прочитаны; разрешены, но пусты — прочитаны', async () => {
    const x = input({ 'a.ts': '' });
    expect((await prepare(x, { folder: null, github: [], chats: null })).chats).toBe(false);
    expect((await prepare(x, { folder: null, github: [], chats: { dirs: [x.dir], exclude: 'нет' } })).chats).toBe(true);
  });
  it('чат, где звали ProductRPG, в факты не идёт: сам, через помощника, под другим именем сервера; похожие чужие инструменты не в счёт', async () => {
    const was = process.env.CLAUDE_CONFIG_DIR;
    const root = tmp();
    process.env.CLAUDE_CONFIG_DIR = root;
    try {
      const x = input({ 'a.ts': '' });
      const at = `projects/${x.dir.replace(/[^A-Za-z0-9]/g, '-')}`;
      const line = (type: string, content: unknown, more: object = {}): string => JSON.stringify({ type, timestamp: '2026-12-01T10:00:00.000Z', message: { content }, ...more });
      const call = (name: string): string => line('assistant', [{ type: 'tool_use', id: 't1', name, input: {} }]);
      const back = (text: string, more: object = {}): string => line('user', [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text }] }], more);
      const talk = line('user', 'Проверил вживую: всё работает');
      const chat = (...l: string[]): string => `${[talk, ...l].join('\n')}\n`;
      const mark = 'Ответ ProductRPG';
      put(root, {
        // Доказательствами не станут.
        [`${at}/bad-direct.jsonl`]: chat(call('mcp__productrpg__list_tasks')), [`${at}/bad-submit.jsonl`]: chat(call('mcp__productrpg__submit_task')),
        [`${at}/bad-named.jsonl`]: chat(call('mcp__levels__get_hero'), back(`${mark}. Раз`)), [`${at}/bad-side.jsonl`]: chat(line('assistant', [{ type: 'tool_use', id: 't1', name: 'mcp__product-rpg__get_task' }], { isSidechain: true })),
        [`${at}/bad-help.jsonl`]: chat(), [`${at}/bad-help/subagents/agent-a.jsonl`]: `${call('mcp__productrpg__get_task')}\n`, [`${at}/bad-text.jsonl`]: chat(line('user', 'Задание ProductRPG: Раз')),
        // Обычные чаты остаются.
        [`${at}/ok-plain.jsonl`]: chat(), [`${at}/ok-asana.jsonl`]: chat(call('mcp__asana__get_task'), back('Купить молоко')), [`${at}/ok-list.jsonl`]: chat(call('mcp__productrpg__list_heroes')),
        [`${at}/ok-code.jsonl`]: chat(call('Read'), back(`export const AGENT_MARK = '${mark}'`)), [`${at}/ok-help.jsonl`]: chat(), [`${at}/ok-help/subagents/agent-b.jsonl`]: `${call('Read')}\nиспорчено mcp__\n${back(mark)}\n`,
      });
      await prepare({ ...x, now: Date.now() }, { folder: null, github: [], chats: { dirs: [x.dir], exclude: 'Задание ProductRPG', marks: [mark] } });
      const out = readdirSync(join(x.dir, 'productrpg-facts/chats')).map((f) => f.slice(11, -3).replace(/\.$/, '')).sort();
      expect(out).toEqual(['ok-asana', 'ok-code', 'ok-help', 'ok-list', 'ok-plain']);
    } finally { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
  });
  it('дата реплики не выводит выписку из папки снимка: такая реплика пропускается, остальные на месте', async () => {
    const was = process.env.CLAUDE_CONFIG_DIR;
    const root = tmp();
    process.env.CLAUDE_CONFIG_DIR = root;
    try {
      const x = input({ 'a.ts': '' });
      const line = (timestamp: string, content: string): string => JSON.stringify({ type: 'user', timestamp, message: { content } });
      put(root, { [`projects/${x.dir.replace(/[^A-Za-z0-9]/g, '-')}/abcdefgh.jsonl`]: `${[line('../../../a', 'мимо папки'), line('../2026-12', 'рядом'), line('2026-12-01T10:00:00.000Z', 'Проверил вживую')].join('\n')}\n` });
      const before = list(x.dir);
      await prepare({ ...x, now: Date.now() }, { folder: null, github: [], chats: { dirs: [x.dir], exclude: 'нет' } });
      expect(readdirSync(join(x.dir, 'productrpg-facts/chats'))).toEqual(['2026-12-01-abcdefgh.md']);
      expect(list(x.dir).filter((f) => !before.includes(f) && f.endsWith('abcdefgh.md'))).toEqual(['productrpg-facts/chats/2026-12-01-abcdefgh.md']);
      expect(existsSync(join(x.dir, '..', 'a-abcdefgh.md'))).toBe(false);
    } finally { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
  });
});

describe.skipIf(process.platform !== 'darwin')('образ DMG', () => {
  // Движки соседних тестов убирают образы в общей временной папке и закрывали бы здешние у нас из-под рук.
  beforeEach(() => { vi.stubEnv('TMPDIR', realpathSync(tmp())); });
  afterEach(() => { vi.unstubAllEnvs(); });
  const create = (): { folder: string; dmg: string } => {
    const folder = tmp();
    const src = tmp();
    put(src, { 'Demo.app/Contents/Info.plist': '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>1.2.3</string></dict></plist>\n' });
    // Свой образ git видит незакоммиченным: другие не открываются.
    g(folder, 'init', '-q');
    mkdirSync(join(folder, 'release'));
    const dmg = join(folder, 'release/Demo.dmg');
    execFileSync('hdiutil', ['create', '-quiet', '-srcfolder', src, '-volname', 'Demo', dmg]);
    return { folder, dmg };
  };
  /** На занятом Mac `hdiutil create` порой сам оставляет новый образ занятым навсегда: такой не открыть никому, делаем другой. */
  const image = (): { folder: string; dmg: string } => {
    for (let i = 0; i < 5; i += 1) { const made = create(); if (!mounted(made.dmg)) return made; }
    throw new Error('hdiutil пять раз подряд оставил новый образ занятым');
  };
  const mounted = (dmg: string): boolean => execFileSync('hdiutil', ['info'], { encoding: 'utf8' }).includes(dmg);
  const left = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('prpg-image-'));

  it('проверяется программа внутри; образ закрыт и не изменился', async () => {
    const { folder, dmg } = image();
    const was = readFileSync(dmg);
    const x = input({ 'a.ts': '' });
    await prepare(x, { folder, github: [], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/builds.md'), 'utf8');
    expect(t).toContain('Внутри образа: Demo.app, версия 1.2.3');
    expect(t).toMatch(/codesign: .+\nspctl: /);
    expect(t).not.toContain('prpg-image-');
    expect(mounted(dmg)).toBe(false);
    expect(readFileSync(dmg).equals(was)).toBe(true);
  }, 60_000);
  it('открытый пользователем образ не закрывается, сбой внутри — закрывается', async () => {
    const { folder, dmg } = image();
    const before = left();
    await expect(lookInside(dmg, async () => { throw new Error('сбой'); })).rejects.toThrow('сбой');
    expect(mounted(dmg)).toBe(false);
    const at = tmp();
    execFileSync('hdiutil', ['attach', '-quiet', '-readonly', '-nobrowse', '-mountpoint', at, dmg]);
    try {
      const x = input({ 'a.ts': '' });
      await prepare(x, { folder, github: [], chats: null });
      expect(readFileSync(join(x.dir, 'productrpg-facts/builds.md'), 'utf8')).toContain('Заглянуть внутрь образа не удалось');
      expect(readdirSync(at)).toContain('Demo.app');
    } finally { execFileSync('hdiutil', ['detach', '-quiet', at]); }
    expect(left()).toEqual(before);
  }, 60_000);
  it('закрыли приложение посреди открытия — образ не висит; оставшийся от мёртвого процесса закрывается', async () => {
    const { dmg } = image();
    for (const ms of [40, 90, 140, 190]) {
      const job = lookInside(dmg, async () => 1).catch(() => null);
      await new Promise((r) => setTimeout(r, ms));
      // Прерванный hdiutil оставлял образ занятым навсегда: закрытие приложения его не трогает.
      killAll();
      expect(await job).toBe(1);
      expect(mounted(dmg)).toBe(false);
    }
    // Настоящий выход: hdiutil доделывает без нас, образ закрывает следующий запуск.
    const [image1, process1] = ['image', 'process'].map((n) => JSON.stringify(resolve(`src/platform/${n}.ts`)));
    for (const ms of [36, 40, 44, 120]) {
      spawnSync(process.execPath, ['--input-type=module', '-e', `import { lookInside } from ${image1}; import { killAll } from ${process1};
        process.on('exit', () => { killAll(); }); setTimeout(() => process.exit(0), ${ms}); await lookInside(${JSON.stringify(dmg)}, () => new Promise(() => {}));`]);
      while (spawnSync('pgrep', ['-f', `hdiutil .*${dmg}`]).status === 0) await new Promise((r) => setTimeout(r, 20));
      await closeLeft();
      expect(mounted(dmg)).toBe(false);
    }
    // Открыли снова сразу: уборка ждёт прежний hdiutil, а не снимает папку у него из-под рук.
    for (const ms of [50, 54, 58, 62, 66, 70]) {
      spawnSync(process.execPath, ['--input-type=module', '-e', `import { lookInside } from ${image1};
        setTimeout(() => process.exit(0), ${ms}); await lookInside(${JSON.stringify(dmg)}, () => new Promise(() => {}));`]);
      await closeLeft();
      while (spawnSync('pgrep', ['-f', `hdiutil .*${dmg}`]).status === 0) await new Promise((r) => setTimeout(r, 20));
      expect(mounted(dmg)).toBe(false);
    }
    const dead = spawnSync('true').pid;
    const at = join(tmpdir(), `prpg-image-${dead}-test`);
    mkdirSync(at);
    execFileSync('hdiutil', ['attach', '-quiet', '-readonly', '-nobrowse', '-mountpoint', at, dmg]);
    await closeLeft();
    expect(existsSync(at)).toBe(false);
    expect(await lookInside(dmg, async (d) => readdirSync(d).includes('Demo.app'))).toBe(true);
  }, 60_000);
  it('образ из git не открывается, ссылка вместо программы не читается', async () => {
    const { folder } = image();
    g(folder, 'init', '-q'); commit(folder, {});
    const bin = join(folder, 'release/X.app/Contents/Frameworks/Electron Framework.framework/Versions/A');
    mkdirSync(bin, { recursive: true });
    symlinkSync('/dev/zero', join(bin, 'Electron Framework'));
    const x = input({ 'a.ts': '' });
    await prepare(x, { folder, github: [], chats: null });
    const t = readFileSync(join(x.dir, 'productrpg-facts/builds.md'), 'utf8');
    expect(t).toContain('Внутрь образа не заглядывали');
    expect(t).toContain('X.app');
    expect(t).not.toContain('Предохранители');
  }, 60_000);
  it('чужой образ не открывается: другой регистр, папка-ссылка, подмодуль, папка без git; свой — открывается', async () => {
    const { folder: from, dmg } = image();
    const see = async (folder: string): Promise<string | null> => {
      const x = input({ 'a.ts': '' });
      await prepare(x, { folder, github: [], chats: null });
      const f = join(x.dir, 'productrpg-facts/builds.md');
      return existsSync(f) ? readFileSync(f, 'utf8') : null;
    };
    const place = (at: string): string => { const d = tmp(); g(d, 'init', '-q'); mkdirSync(join(d, at), { recursive: true }); copyFileSync(dmg, join(d, at, 'A.dmg')); return d; };
    const CLOSED = 'Внутрь образа не заглядывали';
    const upper = place('Release'); commit(upper, {});
    expect(await see(upper)).toContain(CLOSED);
    const link = place('installers'); symlinkSync('installers', join(link, 'dist')); commit(link, {});
    expect(await see(link)).toBeNull();
    const outside = place('x'); symlinkSync(join(from, 'release'), join(outside, 'dist'));
    expect(await see(outside)).toBeNull();
    const nested = place('build'); g(join(nested, 'build'), 'init', '-q'); commit(join(nested, 'build'), {});
    expect(await see(nested)).toContain(CLOSED);
    const plain = tmp(); mkdirSync(join(plain, 'dist')); copyFileSync(dmg, join(plain, 'dist/A.dmg'));
    expect(await see(plain)).toContain(CLOSED);
    const own = place('dist'); writeFileSync(join(own, '.gitignore'), 'dist/\n');
    expect(await see(own)).toContain('Внутри образа: Demo.app');
  }, 60_000);
});

describe('начало нынешней основной версии', () => {
  const at = async (steps: [tag: string | null, day: string, version: string][]): Promise<{ at: string; tagged: boolean } | undefined> => {
    const dir = tmp();
    g(dir, 'init', '-q', '-b', 'main');
    for (const [tag, day, version] of steps) {
      put(dir, { 'package.json': JSON.stringify({ version }), 'src/a.ts': `export const a = '${day}';\n` });
      const env = { ...process.env, GIT_AUTHOR_DATE: `${day}T12:00:00Z`, GIT_COMMITTER_DATE: `${day}T12:00:00Z` };
      execFileSync(GIT, ['-C', dir, 'add', '-A'], { env });
      execFileSync(GIT, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', day], { env });
      if (tag) execFileSync(GIT, ['-C', dir, 'tag', tag], { env });
    }
    return (await prepare({ git: createGit(createPrograms()), repo: { dir, ref: 'HEAD' }, dir, files: ['package.json', 'src/a.ts'], left: [], net: null, now: Date.now() }, { folder: null, github: [], chats: null })).version;
  };
  const day = (v: { at: string; tagged: boolean } | undefined): unknown => [v?.at.slice(0, 10), v?.tagged];
  it('последняя метка предыдущей; версия в коде новее меток — последняя метка', async () => {
    const all: [string | null, string, string][] = [['v1.3.0', '2026-10-01', '1.3.0'], ['v1.3.1', '2026-10-20', '1.3.1'], ['v1.4.0', '2026-11-01', '1.4.0'], ['v1.4.3', '2026-11-20', '1.4.3']];
    expect(day(await at(all))).toEqual(['2026-10-20', true]);
    expect(day(await at([...all, [null, '2026-12-01', '1.5.0']]))).toEqual(['2026-11-20', true]);
  });
  it('у всех меток одна основная версия — с первой из них; исправление старой ветки начала не сдвигает', async () => {
    expect(day(await at([['v1.0.0', '2026-01-01', '1.0.0'], ['v1.0.1', '2026-02-01', '1.0.1'], ['v1.0.2', '2026-10-01', '1.0.2']]))).toEqual(['2026-01-01', true]);
    expect(day(await at([['v1.3.8', '2026-01-01', '1.3.8'], ['v1.4.0', '2026-02-01', '1.4.0'], ['v1.3.9', '2026-03-01', '1.4.0'], ['v1.4.1', '2026-04-01', '1.4.1']]))).toEqual(['2026-01-01', true]);
  });
  it('меток нет или версия первая — 30 дней до последней правки кода', async () => {
    expect(day(await at([[null, '2026-12-01', '1.0.0']]))).toEqual(['2026-11-01', false]);
    expect(day(await at([['v1.0.0', '2026-12-01', '1.0.0']]))).toEqual(['2026-11-01', false]);
  });
});
