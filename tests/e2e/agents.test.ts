import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MODERN, offline } from '../../src/mcp/protocol.ts';
import { toolsOf } from '../../src/mcp/tools.ts';
import { agentUser, type AgentUser } from '../agentUser.ts';
import { commit } from '../helpers.ts';
import { hero, launch, plan, project, sample, seed, world, type Running } from './world.ts';

const open: Running[] = [];
const agents: AgentUser[] = [];
afterEach(async () => { for (const a of agents.splice(0)) a.child.kill(); for (const r of open.splice(0)) await r.close(); });
const go = async (...a: Parameters<typeof launch>): Promise<Running> => { const r = await launch(...a); open.push(r); return r; };
const run = (command: string, args: string[], cwd: string): AgentUser => { const a = agentUser(spawn(command, args, { cwd })); agents.push(a); return a; };
const OWN = resolve('dist/agents/productrpg-mcp');
const NEW = { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} } };
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

describe('productrpg-mcp без приложения', () => {
  it('отвечает то же, что приложение, на обеих версиях; вызов объясняет, что сделать', async () => {
    const a = run(OWN, ['--socket', '/нет/такого.sock'], '/');
    const ready = offline(version) as { legacy: Record<string, object>; modern: Record<string, object>; closed: Record<string, object> };
    expect((await a.ask('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'x' } })).result).toEqual({ ...ready.legacy.initialize, protocolVersion: '2025-06-18' });
    expect((await a.ask('initialize', { protocolVersion: '2024-11-05' })).result).toEqual(ready.legacy.initialize);
    a.send({ method: 'notifications/initialized' });
    expect((await a.ask('tools/list')).result).toEqual({ tools: toolsOf('en') });
    expect((await a.ask('ping')).result).toEqual({});
    expect((await a.ask('tools/call', { name: 'list_heroes' })).result).toEqual(ready.closed.legacy);
    expect((await a.ask('server/discover', NEW)).result).toEqual(ready.modern['server/discover']);
    expect((await a.ask('tools/list', NEW)).result).toEqual(ready.modern['tools/list']);
    expect((await a.ask('tools/call', { name: 'list_heroes', ...NEW })).result).toEqual(ready.closed.modern);
    expect((await a.ask('server/discover')).error?.code).toBe(-32602);
    expect((await a.ask('tools/list', { _meta: { ...NEW._meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } })).error).toMatchObject({ code: -32022, data: { supported: [MODERN, '2025-11-25', '2025-06-18'], requested: '1900-01-01' } });
    expect((await a.ask('ping', NEW)).error?.code).toBe(-32601);
    expect((await a.ask('resources/list')).error?.code).toBe(-32601);
    // Чат закрыли — программа вышла сама.
    const code = new Promise((ok) => { a.child.once('exit', ok); });
    a.child.stdin.end();
    expect(await code).toBe(0);
  });
  it('без приложения вокруг и без --socket не запускается: чужие данные не откроет', async () => {
    for (const args of [[], ['--socket'], ['--other', 'x']]) expect(await new Promise((ok) => { spawn(OWN, args).once('exit', ok); })).toBe(2);
  });
  it('приложение не читает, пока не допишет ответ, — программа не встаёт; ввод закрыли сразу — ответ всё равно пришёл', async () => {
    const dir = resolve('.e2e', `run-${process.env.PRPG_RUN}`, 'slow');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 's.sock');
    rmSync(path, { force: true });
    const N = 60;
    const server = createServer((s) => {
      s.on('error', () => undefined);
      let rest = '';
      s.setEncoding('utf8').on('data', (d: string) => {
        const lines = (rest + d).split('\n');
        rest = lines.pop()!;
        for (const l of lines) {
          const { id } = JSON.parse(l) as { id?: number };
          if (id === undefined) continue;
          s.pause();
          s.write(`${JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'я'.repeat(200_000) }], isError: false } })}\n`, () => s.resume());
        }
      });
    });
    await new Promise<void>((ok) => { server.listen(path, ok); });
    try {
      const a = run(OWN, ['--socket', path], dir);
      const all = await Promise.all(Array.from({ length: N }, () => a.tool('list_heroes', { pad: 'x'.repeat(100_000) })));
      expect(all.filter((x) => !x.bad && x.text.length === 200_000)).toHaveLength(N);
      const b = run(OWN, ['--socket', path], dir);
      const one = b.tool('list_heroes');
      b.child.stdin.end();
      expect((await one).bad).toBe(false);
    } finally { for (const a of agents) a.child.kill(); await new Promise((ok) => { server.close(ok); }); }
  });
  it('приложение закрыло связь — программа закрывает свою сторону сама; за долгий чат память не растёт', async () => {
    const dir = resolve('.e2e', `run-${process.env.PRPG_RUN}`, 'long');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 's.sock');
    rmSync(path, { force: true });
    let gone = 0;
    const server = createServer((s) => {
      let rest = '';
      s.on('error', () => undefined).on('close', () => { gone += 1; });
      s.setEncoding('utf8').on('data', (d: string) => {
        const lines = (rest + d).split('\n');
        rest = lines.pop()!;
        for (const l of lines) {
          const m = JSON.parse(l) as { id?: number; params?: { name?: string } };
          if (m.id === undefined) continue;
          s.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'я'.repeat(14_000) }], isError: false } })}\n`);
          if (m.params?.name === 'last') s.end();
        }
      });
    });
    await new Promise<void>((ok) => { server.listen(path, ok); });
    try {
      const a = run(OWN, ['--socket', path], dir);
      for (let i = 0; i < 40; i += 1) await Promise.all(Array.from({ length: 100 }, () => a.tool('list_heroes')));
      expect(Number(execFileSync('/bin/ps', ['-o', 'rss=', '-p', String(a.child.pid)], { encoding: 'utf8' })) / 1024).toBeLessThan(40);
      await a.tool('last');
      await expect.poll(() => gone).toBe(1);
      expect((await a.tool('list_heroes')).bad).toBe(false);
    } finally { for (const a of agents) a.child.kill(); await new Promise((ok) => { server.close(ok); }); }
  });
  it('путь с пробелом; приложение пропало посреди вызова — агент получает ответ, а не ждёт', async () => {
    const dir = resolve('.e2e', `run-${process.env.PRPG_RUN}`, 'с пробелом');
    mkdirSync(dir, { recursive: true });
    for (const f of ['productrpg-mcp', 'mcp.json']) copyFileSync(join('dist/agents', f), join(dir, f));
    const path = join(dir, 'a b.sock');
    const got: string[] = [];
    let link: Socket | null = null;
    // Приложение, которое услышало вызов и не ответило.
    const server = createServer((s) => { link = s; s.on('error', () => undefined).on('data', (d) => { got.push(...String(d).split('\n').filter(Boolean)); }); });
    const up = (): Promise<void> => new Promise((ok) => { rmSync(path, { force: true }); server.listen(path, ok); });
    await up();
    try {
      const a = run(join(dir, 'productrpg-mcp'), ['--socket', path], dir);
      const lost = [a.tool('list_heroes'), a.tool('list_tasks')];
      await expect.poll(() => got.length).toBe(3);
      expect(JSON.parse(got[0]!)).toMatchObject({ method: 'notifications/productrpg/hello', params: { exchange: 1, cwd: dir } });
      link!.destroy();
      expect(await Promise.all(lost)).toEqual(Array.from({ length: 2 }, () => ({ bad: true, text: expect.stringContaining('ProductRPG закрыта') as string })));
      // Посреди сдачи: она могла уйти на проверку, и «повторите» было бы неправдой.
      const cut = [a.tool('submit_task', { task: 'q-1' }), a.tool('get_task', { task: 'q-1' })];
      await expect.poll(() => got.length).toBe(6);
      link!.destroy();
      expect((await Promise.all(cut)).map((r) => [r.bad, /прервалась.*get_task/.test(r.text), r.text.includes('закрыта')])).toEqual([[true, true, false], [true, false, true]]);
      // Следующий запрос подключается заново.
      void a.tool('list_heroes').catch(() => undefined);
      await expect.poll(() => got.length).toBe(8);
      link!.destroy();
    } finally { await new Promise((ok) => { server.close(ok); }); }
  });
});

describe('productrpg-mcp и приложение', () => {
  it('в настройках: сбой виден и исправляется, скопированный конфиг и команда подключают агента', async () => {
    const w = world('agents-ui');
    const dir = project(w, 'demo', { 'src/sum.ts': 'export const sum = 1;\n' });
    seed(w, [hero('first', { name: 'Диктофон', assessedAt: '2026-12-20T10:00:00.000Z', answers: sample('c'), sources: [{ id: 's', kind: 'folder', path: dir, remote: null }] })]);
    // Файл на месте папки сокета: открыть доступ нельзя.
    writeFileSync(join(w.data, 'agents'), '');
    const r = await go(w);
    const { page } = r;
    const copied = (): Promise<string | undefined> => r.app.evaluate(() => (globalThis as { copied?: string }).copied);
    await r.app.evaluate(({ clipboard }) => { clipboard.writeText = async (t: string) => { (globalThis as { copied?: string }).copied = t; }; });
    await page.getByRole('button', { name: 'Настройки' }).click();
    await page.getByRole('button', { name: /^Агенты/ }).click();
    const access = page.getByRole('switch', { name: 'Доступ для агентов' });
    expect(await access.getAttribute('aria-checked')).toBe('false');
    expect(await page.getByText('Как подключить').count()).toBe(0);
    await access.click();
    await page.getByText(/^Доступ не открылся: /).waitFor();
    expect(await page.getByText('Как подключить').count()).toBe(0);
    rmSync(join(w.data, 'agents'));
    await page.getByRole('button', { name: 'Попробовать снова' }).click();
    await page.getByText('Пока никто не обращался').waitFor();

    await page.getByRole('button', { name: 'Скопировать', exact: true }).click();
    await expect.poll(copied).toContain('mcpServers');
    const { command, args } = (JSON.parse((await copied())!) as { mcpServers: { productrpg: { command: string; args: string[] } } }).mcpServers.productrpg;
    const a = run(command, args, dir);
    await a.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'codex-mcp-client', version: '1' } });
    expect((await a.tool('list_heroes')).text).toContain('Диктофон');
    await page.getByText('Codex, только что').waitFor();

    await page.getByRole('button', { name: 'Claude Code', exact: true }).click();
    await page.getByRole('button', { name: 'Скопировать команду' }).click();
    await expect.poll(copied).toMatch(/^claude mcp add --scope user productrpg -- /);
    // Терминал разберёт команду сам, вместо `claude` — то, что он запустит.
    const b = run('/bin/sh', ['-c', `exec ${(await copied())!.split(' -- ')[1]!}`], dir);
    expect((await b.tool('list_heroes')).text).toContain('Диктофон');

    await access.click();
    await page.getByText('Как подключить').waitFor({ state: 'detached' });
    await expect.poll(() => existsSync(join(w.data, 'agents/mcp.sock'))).toBe(false);
  });
  it('возражение: агент не согласен с находкой, человек принимает её в окне, задание закрыто', async () => {
    const w = world('agents-object');
    const dir = project(w, 'demo', { 'src/sum.ts': 'export const sum = 1;\nexport const two = 2;\n' });
    const flaw = { what: 'Удаление идёт без вопроса', harm: true, file: 'src/sum.ts', line: 1, quote: 'export const sum = 1;' };
    const base = sample('c');
    const answers = { ...base, И8: { ...base['И8']!, verdict: 'no' as const, why: 'Нашлось исключение: Удаление идёт без вопроса.', evidence: [{ kind: 'quote' as const, file: flaw.file, line: 1, quote: flaw.quote, status: 'verified' as const, note: flaw.what }],
      probe: { outcome: 'found' as const, was: 'yes' as const, places: ['src/sum.ts: удаление'], flaws: [flaw], first: { why: 'Удаление спрашивает.', evidence: [{ kind: 'quote' as const, file: flaw.file, line: 2, quote: 'export const two = 2;', status: 'verified' as const }], named: 0 } } } };
    seed(w, [hero('first', { name: 'Диктофон', assessedAt: '2026-12-20T10:00:00.000Z', answers, readers: ['claude'], sources: [{ id: 's', kind: 'folder', path: dir, remote: null }] })], { welcomed: true, net: false, agents: true, agentsSubmit: true, last: { runner: 'claude', model: 'opus', effort: 'medium' } });
    const { page } = await go(w);
    const at = (await page.evaluate(() => window.prpg.agent()))!;
    const a = run(at.command, at.args, dir);
    await a.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '1' } });
    await expect.poll(async () => (await a.tool('list_heroes')).bad, { timeout: 20_000 }).toBe(false);
    const finding = /dispute_finding с ключом:\n- (\S+): /.exec((await a.tool('take_task', { task: 'И8' })).text)![1]!;
    const said = await a.tool('dispute_finding', { finding, kind: 'так задумано', why: 'Корзина хранит удалённое 30 дней' });
    expect(said.bad, said.text).toBe(false);

    await page.locator('.pr-rail-item').nth(1).click();
    await page.locator('.pr-notice').filter({ hasText: 'Агент не согласен' }).getByRole('button', { name: 'Посмотреть' }).click();
    await page.getByText('Корзина хранит удалённое 30 дней').waitFor();
    await page.getByRole('button', { name: 'Согласен', exact: true }).click();
    await page.getByText('Вы приняли: 1').waitFor();
    await expect.poll(async () => (await a.tool('list_tasks')).text, { timeout: 20_000 }).not.toContain('Ключ: И8');
  });
  it('весь круг: человек разрешил, агент взял, исправил и сдал, окно показывает ход и кто сдал', async () => {
    const w = world('agents-work');
    const dir = project(w, 'demo', { 'src/sum.ts': 'export const sum = 1;\n', 'README.md': '# Demo\n' });
    seed(w, [hero('first', { name: 'Диктофон', assessedAt: '2026-12-20T10:00:00.000Z', answers: sample('c'), readers: ['claude'], sources: [{ id: 's', kind: 'folder', path: dir, remote: null }] })], { welcomed: true, net: false, agents: true, last: { runner: 'claude', model: 'opus', effort: 'medium' } });
    plan(w, { answers: { '*': { verdict: 'нет', why: 'Удаление идёт сразу, без вопроса' } } });
    const r = await go(w);
    const { page } = r;
    const at = (await page.evaluate(() => window.prpg.agent()))!;
    const a = run(at.command, at.args, dir);
    await a.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '1' } });
    await expect.poll(async () => (await a.tool('list_heroes')).bad, { timeout: 20_000 }).toBe(false);
    expect((await a.tool('take_task', { task: 'И8' })).text).toContain('Сдавать работу на проверку');

    await page.getByRole('button', { name: 'Настройки' }).click();
    await page.getByRole('button', { name: /^Агенты/ }).click();
    const allow = page.getByRole('switch', { name: 'Сдавать работу на проверку' });
    expect(await allow.getAttribute('aria-checked')).toBe('false');
    await allow.click();
    await page.getByRole('switch', { name: 'Сдавать работу на проверку', checked: true }).waitFor();
    const perDay = page.getByRole('group', { name: 'Проверок за сутки' });
    expect(await perDay.getByRole('button', { pressed: true }).textContent()).toBe('20');
    await perDay.getByRole('button', { name: 'Без предела' }).click();
    await page.getByText('Агенты могут потратить всю подписку, а у модели по API — все деньги на счёте.').waitFor();
    expect(await perDay.getByRole('button', { pressed: true }).textContent()).toBe('Без предела');

    const taken = await a.tool('take_task', { task: 'И8' });
    expect(taken.bad, taken.text).toBe(false);
    const task = /Номер задания: (q-[\w-]+)/.exec(taken.text)![1]!;
    await page.getByText(/^Claude Code, только что: взял «.+» у героя «Диктофон»$/).waitFor();
    commit(dir, { 'src/undo.ts': 'export const undo = 1;\n' });
    expect((await a.tool('submit_task', { task })).bad).toBe(false);
    expect((await a.tool('get_task', { task, wait: true })).text).toMatch(/Пока не засчитано\.\n> Удаление идёт сразу, без вопроса/);

    plan(w, { file: 'src/undo.ts', quote: 'export const undo' });
    commit(dir, { 'src/undo.ts': 'export const undo = 2;\n' });
    writeFileSync(join(w.bin, 'hold'), '');
    expect((await a.tool('submit_task', { task })).bad).toBe(false);
    await page.getByText(/^Claude Code, только что: сдал «.+» у героя «Диктофон»$/).waitFor();
    await page.locator('.pr-rail-item').nth(1).click();
    await page.getByRole('button', { name: 'Смотреть' }).first().click();
    await page.getByText('Сдал агент: Claude Code').waitFor();
    await page.locator('.pr-steps').waitFor();
    rmSync(join(w.bin, 'hold'));
    expect((await a.tool('get_task', { task, wait: true })).text).toContain('Засчитано.');
    await page.getByText('Вижу. Засчитано').waitFor();
    await page.getByText('Сдал агент: Claude Code').waitFor();
    await page.getByRole('button', { name: 'К герою' }).click();
    await page.locator('.pr-tabs nav').getByRole('button', { name: 'История' }).click();
    await page.locator('.pr-log-day li').filter({ hasText: 'агент Claude Code' }).filter({ hasText: 'Принято' }).first().waitFor();
  });
  it('открыли, выключили, перезапустили сценарии, закрыли — один и тот же агент работает дальше', async () => {
    const w = world('agents');
    const dir = project(w, 'demo', { 'src/sum.ts': 'export const sum = 1;\n' });
    seed(w, [hero('first', { name: 'Диктофон', assessedAt: '2026-12-20T10:00:00.000Z', answers: sample('c'), sources: [{ id: 's', kind: 'folder', path: dir, remote: null }] }), hero('second', { name: 'Чужой' })]);
    const r = await go(w);
    const at = (await r.page.evaluate(() => window.prpg.agent()))!;
    expect(at.args).toEqual(['--socket', join(w.data, 'agents/mcp.sock')]);
    const a = run(at.command, at.args, join(dir, 'src'));
    await a.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '1' } });
    expect((await a.tool('list_heroes')).text).toContain('ProductRPG закрыта или доступ для агентов выключен');

    const turn = (agents: boolean): Promise<void> => r.page.evaluate((on) => window.prpg.call('saveSettings', { agents: on }), agents);
    await turn(true);
    const list = await a.tool('list_heroes');
    expect(list.text).toContain('Диктофон');
    expect(list.text).not.toContain('Чужой');
    // Приветствие приложение не слышало: имя передала сама программа.
    expect((await r.page.evaluate(() => window.prpg.call('state'))).agents.last?.who).toBe('Claude Code');
    const key = /Ключ: (\S+?)(?:\.|$)/m.exec((await a.tool('list_tasks')).text)![1]!;
    expect((await a.tool('get_task', { task: key })).text).toContain('Задание ProductRPG: Диктофон');

    await turn(false);
    expect((await a.tool('list_heroes')).bad).toBe(true);
    await turn(true);
    expect((await a.tool('list_heroes')).bad).toBe(false);

    await r.page.evaluate(() => window.prpg.restart());
    await expect.poll(async () => (await a.tool('list_heroes')).bad, { timeout: 20_000 }).toBe(false);

    open.splice(0);
    await r.close();
    expect((await a.tool('list_heroes')).bad).toBe(true);
    // Доступ остался включён: после открытия агент видит героя сам.
    await go(w);
    await expect.poll(async () => (await a.tool('list_heroes')).bad, { timeout: 20_000 }).toBe(false);
    expect(a.child.exitCode).toBeNull();
  });
});
