import { mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { memoryKeys, type Keys } from '../src/app/api.ts';
import { createEngine, type Engine } from '../src/app/engine.ts';
import { ANSWER_SCHEMA } from '../src/core/form.ts';
import type { ApiId } from '../src/core/types.ts';
import { serviceUrl } from '../src/platform/http.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { createApi, type ApiOptions } from '../src/runners/api.ts';
import { createReader, fit } from '../src/runners/apiTools.ts';
import { grow, Overflow, refusal } from '../src/runners/apiWire.ts';
import type { RunnerError, Runner } from '../src/runners/types.ts';
import { fakeApi, probe, results, type FakeApi, type Say, type Seen } from './fakeApi.ts';
import { put, repo, tmp } from './helpers.ts';
import { quests } from './quests.ts';

const open: { close(): Promise<unknown> }[] = [];
afterEach(async () => { for (const x of open.splice(0)) await x.close(); });
const service = async (...a: Parameters<typeof fakeApi>): Promise<FakeApi> => { const s = await fakeApi(...a); open.push(s); return s; };

const schema = { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'string' } } };
const box = (): string => { const root = tmp(); put(root, { 'hero/src/a.ts': 'const visible = "МОЖНО-ЧИТАТЬ";\nconst two = 22;\n', 'hero/README.md': '# Демо\n', 'hero/.env': 'KEY=СЕКРЕТ-ENV\n', 'other/secret.txt': 'ЧУЖОЙ-ФАЙЛ\n' }); symlinkSync(join(root, 'other/secret.txt'), join(root, 'hero/link.txt')); return root; };
const ask = (dir: string) => ({ dir, system: 'с', prompt: 'в', schema, model: 'fake', effort: 'default', timeoutMs: 20_000 });
const api = (url: string, more: Partial<ApiOptions> = {}): Runner => createApi({ id: 'api-test1', name: 'Сервис', url, model: 'fake', needsKey: true, key: async () => 'secret-key-1', pauses: [1, 1], ...more });
const answer = (ok: unknown = 'да'): Say => ({ calls: [{ name: 'answer', args: { ok } }] });

describe('адрес сервиса', () => {
  it('понимает то, что вставляют люди', () => {
    expect(['https://api.deepseek.com', 'api.deepseek.com/', 'https://x.ai/v1/chat/completions', ' http://localhost:11434/v1/ ', 'http://192.168.1.5:1234/v1/models'].map(serviceUrl))
      .toEqual(['https://api.deepseek.com', 'https://api.deepseek.com', 'https://x.ai/v1', 'http://localhost:11434/v1', 'http://192.168.1.5:1234/v1']);
  });
  it('открытым текстом наружу ключ не отправит', () => {
    for (const u of ['http://api.deepseek.com', 'http://localhost.evil.com', 'http://8.8.8.8/v1', 'http://[::ffff:8.8.8.8]/v1', 'ftp://localhost', 'https://a:b@x.com', '']) expect(() => serviceUrl(u), u).toThrow();
  });
});

describe('чтение снимка', () => {
  it('файлы, поиск и чтение с номерами строк', async () => {
    const steps: string[] = [];
    const r = createReader(join(box(), 'hero'), new AbortController().signal, (s) => steps.push(s));
    expect((await r.run('list_files', {}, 9_000)).split('\n')).toEqual(['README.md', 'src/a.ts', '']);
    expect(await r.run('list_files', { pattern: '*.ts' }, 9_000)).toBe('src/a.ts\n');
    expect(await r.run('search', { pattern: 'two = \\d+' }, 9_000)).toBe('src/a.ts:2:const two = 22;');
    expect(await r.run('search', { pattern: 'можно', ignore_case: true, files: 'src/**' }, 9_000)).toContain('src/a.ts:1:');
    expect(await r.run('search', { pattern: 'можно', files: '*.md' }, 9_000)).toBe('Ничего не нашлось');
    expect(await r.run('search', { pattern: '(' }, 9_000)).toContain('Ошибка в выражении');
    expect(await r.run('read_file', { path: 'src/a.ts', from: 2 }, 9_000)).toBe('2\tconst two = 22;\n3\t\n');
    expect(await r.run('read_file', { path: './src/a.ts', lines: 1 }, 9_000)).toContain('дальше — from: 2');
    expect(await r.run('read_file', { path: 'src' }, 9_000)).toContain('папка');
    expect(steps).toContain('src/a.ts');
  });
  it('маски видят имена с точкой, папки и скобки', async () => {
    const d = tmp();
    put(d, { '.github/workflows/ci.yml': 'run\n', '.claude/rules.md': 'run\n', '.eslintrc': 'run\n', 'src/a.yml': 'run\n', 'src/in/b.ts': 'run\n', 'app/[id]/page.tsx': 'run\n', 'README.md': 'run\n', '.env': 'run\n' });
    const r = createReader(d, new AbortController().signal);
    const list = async (pattern: string): Promise<string> => (await r.run('list_files', { pattern }, 9_000)).trim().split('\n').join(' ');
    for (const m of ['*.yml', '**/*.yml', '**/*.{yml,yaml}', './**/*.yml', `${d}/**/*.yml`]) expect(await list(m), m).toBe('.github/workflows/ci.yml src/a.yml');
    for (const m of ['.github/**', '.github', '.github/', '{.github,.gitlab}/**', '.github/workflows', '**/.github/**', '.*/**/*.yml']) expect(await list(m), m).toBe('.github/workflows/ci.yml');
    for (const m of ['src', 'src/', './src', 'src/**']) expect(await list(m), m).toBe('src/a.yml src/in/b.ts');
    expect(await list('src/*')).toBe('src/a.yml');
    for (const m of ['app/[id]/**', 'app/[id]', '[id]', 'app/[id]/*.tsx', 'app/[id]/page.tsx']) expect(await list(m), m).toBe('app/[id]/page.tsx');
    expect(await list('src/[a-c].yml')).toBe('src/a.yml');
    expect(await list('*.eslintrc')).toBe('.eslintrc');
    expect(await list('*.md')).toBe('.claude/rules.md README.md');
    for (const m of ['**', '*', '.', '**/*']) expect((await list(m)).split(' '), m).toHaveLength(7);
    expect(await list('.env')).toBe('Таких файлов нет');
    expect(await r.run('search', { pattern: 'run', files: '**/*.yml' }, 9_000)).toContain('.github/workflows/ci.yml:1:run');
  });
  it('наружу, по ссылке и к секретам не попасть', async () => {
    const root = box();
    const dir = join(root, 'hero');
    const r = createReader(dir, new AbortController().signal);
    const said = await Promise.all([
      ...['../other/secret.txt', join(root, 'other/secret.txt'), 'link.txt', '.env', './.env', `${dir}/.env`, `${dir}/../other/secret.txt`, '/etc/passwd'].map((path) => r.run('read_file', { path }, 9_000)),
      ...['ЧУЖОЙ', 'СЕКРЕТ'].map((pattern) => r.run('search', { pattern }, 9_000)), r.run('search', { pattern: 'ЧУЖОЙ', files: '../**' }, 9_000), r.run('search', { pattern: '-f/etc/passwd' }, 9_000),
      r.run('list_files', { pattern: '../**' }, 9_000), r.run('write_file', { path: 'x' }, 9_000),
    ]);
    for (const s of said) expect(s).not.toMatch(/ЧУЖОЙ-ФАЙЛ|СЕКРЕТ-ENV|root:/);
    expect(readdirSync(dir).sort()).toEqual(['.env', 'README.md', 'link.txt', 'src']);
  });
  it('длинное обрезает и говорит, как читать дальше', async () => {
    const d = tmp();
    put(d, { 'big.txt': Array.from({ length: 5_000 }, (_, i) => `строка ${i + 1}`).join('\n') });
    const r = createReader(d, new AbortController().signal);
    expect(await r.run('read_file', { path: 'big.txt', lines: 9_999 }, 1_000)).toMatch(/всего строк 5000, дальше — from: \d+$/);
    expect(await r.run('search', { pattern: 'строка' }, 90_000)).toContain('это не всё');
  });
});

describe('ответ по форме', () => {
  it('мелочи поправляет, пропажу по делу называет', () => {
    const bad: string[] = [];
    const v = fit({ run: 'x', summary: 's', answers: JSON.stringify([{ id: 'А1', verdict: 'да', why: 'w', evidence: [{ kind: 'quote', file: 'a', line: '12', quote: 'null' }] }]) }, ANSWER_SCHEMA, bad);
    expect(bad).toEqual([]);
    expect(v).toMatchObject({ unreleased: null, answers: [{ exceptions: [], evidence: [{ line: 12, quote: null, where: null }] }] });
    fit({ run: 'x', summary: 's', answers: [{ id: 'А1', verdict: 'yes' }] }, ANSWER_SCHEMA, bad);
    expect(bad.join()).toMatch(/verdict: только да.*why: поле пропущено/);
    // Код в ответе остаётся строкой, даже если похож на число или null.
    expect(fit({ ok: 'null' }, schema, bad)).toEqual({ ok: 'null' });
  });
  it('куски сшиваются, незнакомые поля сервиса остаются', () => {
    const m = {};
    grow(m, { tool_calls: [{ index: 0, id: 'a', function: { name: 'read_file', arguments: '{"p' }, extra_content: { google: { thought_signature: 'S' } } }], reasoning_details: [{ index: 0, type: 'reasoning.text', text: 'ду' }] });
    grow(m, { tool_calls: [{ index: 0, id: '', function: { name: 'read_file', arguments: '":1}' } }], reasoning_details: [{ index: 0, type: 'reasoning.text', text: 'маю' }] });
    grow(m, { tool_calls: [{ index: 1, id: 'b', function: { name: 'search', arguments: '{}' } }] });
    expect(m).toMatchObject({ tool_calls: [{ id: 'a', function: { name: 'read_file', arguments: '{"p":1}' }, extra_content: { google: { thought_signature: 'S' } } }, { id: 'b' }], reasoning_details: [{ text: 'думаю' }] });
  });
});

describe('модель по API', () => {
  it('имя поля от сервиса не меняет общего предка объектов', () => {
    const m: Record<string, unknown> = {};
    for (const bad of ['{"__proto__":{"shell":"/bin/sh"}}', '{"constructor":{"prototype":{"shell":"/bin/sh"}}}', '{"tool_calls":[{"index":0,"function":{"__proto__":{"shell":"/bin/sh"},"name":"search"}}]}', '{"extra":{"a":{"__proto__":{"shell":"/bin/sh"}}}}']) grow(m, JSON.parse(bad) as Record<string, unknown>);
    expect(({} as { shell?: unknown }).shell).toBeUndefined();
    expect(m).toEqual({ tool_calls: [{ index: 0, function: { name: 'search' } }], extra: { a: {} } });
  });
  it('два вызова под одним номером не склеивает, новый id у продолжения терпит', () => {
    const m = {};
    grow(m, { tool_calls: [{ index: 0, id: 'a', function: { name: 'read_file', arguments: '{"path":"a"}' } }] });
    grow(m, { tool_calls: [{ index: 0, id: 'b', function: { name: 'read_file', arguments: '{"path":' } }] });
    grow(m, { tool_calls: [{ index: 0, id: 'c', function: { arguments: '"b"}' } }] });
    expect(m).toMatchObject({ tool_calls: [{ id: 'a', function: { arguments: '{"path":"a"}' } }, { function: { arguments: '{"path":"b"}' } }] });
  });
  it('прерванный сервисом ответ повторяет, фильтр называет', async () => {
    const s = await service((n) => (n === 1 ? { text: 'пол', finish: 'insufficient_system_resource' } : n === 2 ? { text: 'пол', finish: 'error' } : answer()));
    expect((await api(s.url).ask(ask(tmp()))).json).toEqual({ ok: 'да' });
    expect(s.chats()[2]!.body!.messages).toHaveLength(2);
    const f = await service(() => ({ text: 'x', finish: 'content_filter' }));
    await expect(api(f.url).ask(ask(tmp()))).rejects.toMatchObject({ kind: 'failed', message: expect.stringContaining('фильтр') as string });
    expect(f.chats()).toHaveLength(1);
  });
  it('ошибки, которые легко перепутать', () => {
    const say = (status: number, message: string): Error => refusal({ name: 'С', url: '', key: 'mykey-ABCDEFGHIJKLMNOP' }, status, JSON.stringify({ error: { message } }), 'm');
    expect(say(500, 'context length exceeded')).toBeInstanceOf(Overflow);
    expect(say(404, 'This is not a chat model and thus not supported in the v1/chat/completions endpoint.').message).toContain('не для разговора');
    expect(say(400, `${'x'.repeat(285)} mykey-ABCDEFGHIJKLMNOP`).message).not.toContain('mykey');
  });
  it('ключ не отдают или адрес испорчен — ждать вечно и ходить наружу не станет', async () => {
    const stuck = api('http://127.0.0.1:1', { key: () => new Promise(() => undefined), patience: 50 });
    expect(await stuck.status()).toMatchObject({ state: 'offline', note: expect.stringContaining('Всегда разрешать') as string });
    // Разрешили позже — состояние узнаём заново сами; отказали — второй раз не спрашиваем.
    for (const [given, times] of [['k', 1], [null, 0]] as const) {
      let give = (_: string | null): void => undefined;
      let late = 0;
      const slow = api('http://127.0.0.1:1', { key: () => new Promise((ok) => { give = ok; }), patience: 20, late: () => { late += 1; } });
      expect(await slow.status()).toMatchObject({ state: 'offline' });
      give(given);
      await new Promise((ok) => setTimeout(ok, 10));
      expect(late).toBe(times);
    }
    await expect(stuck.ask({ ...ask(tmp()), timeoutMs: 100 })).rejects.toMatchObject({ kind: 'timeout' });
    for (const url of ['не адрес', 'http://api.example.com']) expect(await api(url).status(), url).toMatchObject({ state: 'offline', note: expect.stringContaining('испорчен') as string });
  });
  it('читает, отвечает, мысли возвращаются, секреты не уходят', async () => {
    const dir = join(box(), 'hero');
    const steps: string[] = [];
    const s = await service((n) => (n === 1 ? { text: 'Смотрю', calls: [{ name: 'read_file', args: { path: 'src/a.ts' } }, { name: 'read_file', args: { path: '.env' } }, { name: 'read_file', args: { path: '../other/secret.txt' } }, { name: 'search', args: { pattern: 'a|b[0-9]+' } }] } : answer()), { key: 'secret-key-1' });
    const r = await api(s.url).ask({ ...ask(dir), onStep: (x) => steps.push(x) });
    expect(r).toMatchObject({ json: { ok: 'да' }, model: 'fake-1.5', usage: { input: 200, output: 20, usd: null, turns: 2, cached: null } });
    const [first, second] = s.chats();
    expect(first!.body!.tools!.map((t) => t.function.name)).toEqual(['list_files', 'search', 'read_file', 'answer']);
    expect(first!.body).not.toHaveProperty('reasoning_effort');
    expect(second!.body!.messages[2]).toMatchObject({ role: 'assistant', content: 'Смотрю', reasoning_content: 'думаю' });
    expect(results(second!)[0]).toContain('МОЖНО-ЧИТАТЬ');
    expect(JSON.stringify(s.seen)).not.toMatch(/СЕКРЕТ-ENV|ЧУЖОЙ-ФАЙЛ/);
    expect(steps[0]).toBe('src/a.ts');
    expect(steps.at(-1)).toBe('ищет по коду');
  });
  it('зачем читает — словами модели; не сказала или прислала не строку — чтение идёт как раньше', async () => {
    const steps: unknown[] = [];
    const s = await service((n) => (n === 1 ? { calls: [{ name: 'read_file', args: { path: 'src/a.ts', why: ' смотрит числа ' } }, { name: 'search', args: { pattern: 'two', why: 'ищет двойку' } }, { name: 'read_file', args: { path: 'src/a.ts', why: { a: 1 } } }, { name: 'read_file', args: { path: 'src/a.ts' } }] } : answer()));
    await api(s.url).ask({ ...ask(join(box(), 'hero')), onStep: (what, why) => steps.push([what, why]) });
    expect(steps).toEqual([['src/a.ts', 'смотрит числа'], ['ищет по коду', 'ищет двойку'], ['src/a.ts', ''], ['src/a.ts', '']]);
    const said = results(s.chats()[1]!);
    expect([said[2], said[3]]).toEqual([said[0], said[0]]);
    // Кавычки в фразе рядом с обратной чертой починить нельзя: теряем фразу, а не поиск.
    const broken = await service((n) => (n === 1 ? { calls: [{ name: 'search', args: String.raw`{"pattern":"two = \\d+","why":"проверяет "отмену" удаления"}` }] } : answer()));
    steps.length = 0;
    await api(broken.url).ask({ ...ask(join(box(), 'hero')), onStep: (what, why) => steps.push([what, why]) });
    expect(results(broken.chats()[1]!)[0]).toBe('src/a.ts:2:const two = 22;');
    expect(steps).toEqual([['ищет по коду', '']]);
  });
  it('токены из кэша понимает и у OpenAI, и у DeepSeek; ноль — это ноль, а не «не сказано»', async () => {
    for (const [usage, cached] of [[{ prompt_tokens_details: { cached_tokens: 60 } }, 120], [{ prompt_cache_hit_tokens: 40, prompt_cache_miss_tokens: 60 }, 80], [{ prompt_tokens_details: { cached_tokens: 0 } }, 0], [{ prompt_tokens_details: null }, null]] as const) {
      const s = await service((n) => (n === 1 ? { calls: [{ name: 'list_files', args: {} }] } : answer()), { usage });
      expect((await api(s.url).ask(ask(tmp()))).usage, JSON.stringify(usage)).toMatchObject({ input: 200, turns: 2, cached });
    }
  });
  it('усилие отправляет, только если его выбрали', async () => {
    const s = await service(() => answer());
    await api(s.url).ask({ ...ask(tmp()), effort: 'high' });
    expect(s.chats()[0]!.body!.reasoning_effort).toBe('high');
    const no = await service(() => ({ status: 400, error: { message: "Unsupported parameter: 'reasoning_effort'" } }));
    await expect(api(no.url).ask({ ...ask(tmp()), effort: 'high' })).rejects.toMatchObject({ kind: 'setup', message: expect.stringContaining('Как у модели') as string });
  });
  it('ответ сразу целиком и ответ текстом тоже годятся', async () => {
    const whole = await service(() => ({ ...answer(), json: true }));
    expect((await api(whole.url).ask(ask(tmp()))).json).toEqual({ ok: 'да' });
    const plain = await service(() => ({ text: 'Вот:\n```json\n{"ok": "да"}\n```' }));
    expect((await api(plain.url).ask(ask(tmp()))).json).toEqual({ ok: 'да' });
  });
  it('не по форме — просит поправить, но не бесконечно', async () => {
    const s = await service((n) => (n === 1 ? { calls: [{ name: 'answer', args: '{"ok": "обор' }] } : n === 2 ? { calls: [{ name: 'answer', args: {} }] } : answer()));
    expect((await api(s.url).ask(ask(tmp()))).json).toEqual({ ok: 'да' });
    expect(results(s.chats()[2]!)[1]).toContain('ok: поле пропущено');
    // Оборванные аргументы в историю не возвращаем: сервис их не примет.
    expect(s.chats()[1]!.body!.messages[2]).toMatchObject({ role: 'assistant', tool_calls: [{ function: { name: 'answer', arguments: '{}' } }] });
    const never = await service(() => ({ text: 'не буду' }));
    await expect(api(never.url).ask(ask(tmp()))).rejects.toMatchObject({ kind: 'format' });
    expect(never.chats().length).toBeLessThan(6);
  });
  it('замечание к ответу: исправляет в том же разговоре, второй раз не сверяем, расход отдельно', async () => {
    const read: Say = { calls: [{ name: 'read_file', args: { path: 'src/a.ts' } }] };
    // В одном ходе два ответа и чтение: ответ получает каждый вызов.
    const s = await service((n) => (n === 1 ? read : n === 2 ? { calls: [...answer('рано').calls!, ...read.calls!, ...answer('ещё').calls!] } : n === 3 ? read : answer('исправлено')));
    const asked: unknown[] = [];
    const review = async (v: unknown): Promise<string> => { asked.push(v); return 'ИСПРАВЬ'; };
    expect(await api(s.url).ask({ ...ask(join(box(), 'hero')), review })).toMatchObject({ json: { ok: 'исправлено' }, usage: { input: 200, turns: 2 }, fix: { usage: { input: 200, turns: 2 } } });
    expect(asked).toEqual([{ ok: 'рано' }]);
    const last = s.chats().at(-1)!;
    expect(last.body!.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['в', 'ИСПРАВЬ']);
    expect(results(last).map((r) => (r.includes('МОЖНО-ЧИТАТЬ') ? 'файл' : r.split('.')[0]))).toEqual(['файл', 'Ответ сверен и пока не принят', 'файл', 'Ответ сверен и пока не принят', 'файл']);
    // Ответ текстом получает замечание обычным сообщением; принятый с первого раза расхода на исправление не имеет.
    const said = await service((n) => ({ text: `{"ok":"${n}"}` }));
    expect((await api(said.url).ask({ ...ask(tmp()), review })).json).toEqual({ ok: '2' });
    expect(said.chats()[1]!.body!.messages.at(-1)).toMatchObject({ role: 'user', content: 'ИСПРАВЬ' });
    expect(await api(said.url).ask({ ...ask(tmp()), review: async () => null })).not.toHaveProperty('fix');
  });
  it('замечание после «время вышло»: читать снова можно, но не бесконечно; сбой не теряет расход', async () => {
    const review = async (): Promise<string> => 'ИСПРАВЬ';
    const late = (s: Seen): boolean => String(s.body!.messages.at(-1)!.content).includes('Время на чтение вышло');
    const noted = (s: Seen): boolean => s.body!.messages.some((m) => m.content === 'ИСПРАВЬ');
    let fixes = 0;
    const s = await service((_n, x) => { const fixing = noted(x); if (late(x)) return answer(fixing ? 'исправлено' : 'рано'); if (fixing) fixes += 1; return { calls: [{ name: 'read_file', args: { path: 'src/a.ts' } }] }; });
    expect((await api(s.url, { turns: 3 }).ask({ ...ask(join(box(), 'hero')), review })).json).toEqual({ ok: 'исправлено' });
    expect(fixes).toBe(15);
    expect(results(s.chats().at(-1)!).at(-1)).toContain('МОЖНО-ЧИТАТЬ');
    const bad = await service((n) => (n === 1 ? answer('рано') : n === 2 ? { calls: [{ name: 'list_files', args: {} }] } : { status: 401, error: { message: 'no' } }));
    await expect(api(bad.url).ask({ ...ask(tmp()), review })).rejects.toMatchObject({ kind: 'login', usage: { input: 100, turns: 1 }, fix: { usage: { input: 100, turns: 1 } } });
    const never = await service((n) => (n === 1 ? answer('рано') : { text: 'не знаю' }));
    await expect(api(never.url).ask({ ...ask(tmp()), review })).rejects.toMatchObject({ kind: 'format', usage: { turns: 1 }, fix: { usage: { turns: 4 } } });
    const stop = new AbortController();
    const hung = await service((n) => { if (n === 1) return answer('рано'); stop.abort(); return { hang: true }; });
    await expect(api(hung.url).ask({ ...ask(tmp()), review, signal: stop.signal })).rejects.toMatchObject({ kind: 'stopped', usage: { turns: 1 } });
    const slow = await service((n) => (n === 1 ? answer('рано') : { hang: true }));
    await expect(api(slow.url).ask({ ...ask(tmp()), review, timeoutMs: 300 })).rejects.toMatchObject({ kind: 'timeout', usage: { turns: 1 } });
  });
  it('окно почти полно: прочитанное уступает место, а замечание остаётся', async () => {
    const d = tmp();
    put(d, { 'big.txt': 'строка\n'.repeat(3_000) });
    const note = `ИСПРАВЬ ${'подробно '.repeat(60)}`;
    const s = await service((n) => (n === 6 ? answer('рано') : n === 12 ? answer('исправлено') : { calls: [{ name: 'read_file', args: { path: 'big.txt', from: n } }] }), { models: [{ id: 'fake', context_length: 20_000 }], usage: { prompt_tokens: 19_000 } });
    const a = api(s.url);
    await a.status();
    expect((await a.ask({ ...ask(d), review: async () => note })).json).toEqual({ ok: 'исправлено' });
    const last = s.chats().at(-1)!;
    expect(results(last).filter((r) => r.includes('убран')).length).toBeGreaterThan(3);
    expect(last.body!.messages.filter((m) => m.content === note)).toHaveLength(1);
  });
  it('читает без конца — просим закончить', async () => {
    const s = await service((_n, x) => (JSON.stringify(x.body!.messages).includes('Время на чтение вышло') ? answer() : { calls: [{ name: 'list_files', args: {} }] }));
    expect((await api(s.url, { turns: 5 }).ask(ask(tmp()))).json).toEqual({ ok: 'да' });
    expect(s.chats().length).toBe(6);
  });
  it('перегрузку и обрыв переживает, остальное объясняет', async () => {
    const s = await service((n) => (n === 1 ? { status: 503, error: { message: 'busy' } } : n === 2 ? { text: 'пол', cut: true } : answer()));
    expect((await api(s.url).ask(ask(tmp()))).json).toEqual({ ok: 'да' });
    const fails: [Say, string][] = [
      [{ status: 402, error: { message: 'Insufficient Balance' } }, 'limit'], [{ status: 429, error: { message: 'slow down' } }, 'limit'], [{ status: 429, error: { code: 'insufficient_quota', message: 'x' } }, 'limit'],
      [{ status: 404, error: { message: 'The model `x` does not exist' } }, 'setup'], [{ status: 404, error: { message: 'No endpoints found that support tool use' } }, 'setup'], [{ status: 422, error: { message: 'bad' } }, 'failed'],
    ];
    for (const [say, kind] of fails) { const f = await service(() => say); await expect(api(f.url).ask(ask(tmp())), JSON.stringify(say)).rejects.toMatchObject({ kind }); }
    const wrong = await service(() => answer(), { key: 'другой' });
    await expect(api(wrong.url).ask(ask(tmp()))).rejects.toMatchObject({ kind: 'login' });
    await expect(api('http://127.0.0.1:1').ask(ask(tmp()))).rejects.toMatchObject({ kind: 'failed', message: 'Нет связи с Сервис. Проверьте интернет и повторите' });
  });
  it('когда вернётся лимит', () => {
    const e = refusal({ name: 'С', url: '', key: null }, 429, '{}', 'm', 3_600_000) as RunnerError;
    expect(Math.round((Date.parse(e.until!) - Date.now()) / 60_000)).toBe(60);
  });
  it('ключ не попадает в текст ошибки', () => {
    const e = refusal({ name: 'С', url: '', key: 'my-key-9' }, 400, JSON.stringify({ error: { message: 'bad my-key-9 or sk-abc12345***' } }), 'm');
    expect(e.message).toMatch(/^С отклонил запрос \(400\)\. .+ Сервис ответил: bad … or …$/);
  });
  it('облако держит девять вопросов сразу, своя сеть — три', () => {
    for (const u of ['https://api.deepseek.com', 'https://openrouter.ai/api/v1']) expect(api(u).atOnce, u).toBe(11);
    for (const u of ['http://localhost:11434/v1', 'http://192.168.1.5:1234/v1', 'https://mac.local/v1', 'не адрес']) expect(api(u).atOnce, u).toBe(3);
  });
  it('девять вопросов сразу к сервису без `stream_options`: отвечены все', async () => {
    const s = await service(async (_n, x) => {
      await new Promise((r) => setTimeout(r, 50));
      return x.body!.stream_options ? { status: 400, error: { message: 'Unknown field stream_options' } } : answer();
    });
    const one = api(s.url);
    const dir = join(box(), 'hero');
    expect((await Promise.all(Array.from({ length: 9 }, () => one.ask(ask(dir))))).map((r) => r.json)).toEqual(Array.from({ length: 9 }, () => ({ ok: 'да' })));
  });
  it('не хватило места — старое убирает, `stream_options` тоже', async () => {
    const d = tmp();
    put(d, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}.txt`, `ФАЙЛ-${i} ${'x'.repeat(3_000)}`])));
    let options = 0;
    const s = await service((n, x) => {
      if (x.body!.stream_options) { options += 1; return { status: 400, error: { message: 'Unknown field stream_options' } }; }
      if (results(x).filter((r) => r.includes('ФАЙЛ')).length > 7) return { status: 400, error: { message: 'This model has a maximum context length of 8192 tokens' } };
      return results(x).length < 9 ? { calls: [{ name: 'read_file', args: { path: `f${results(x).length}.txt` } }] } : answer(`${n}`);
    });
    expect((await api(s.url).ask(ask(d))).json).toHaveProperty('ok');
    expect(options).toBe(1);
    expect(results(s.chats().at(-1)!)[0]).toContain('убран');
    const tiny = await service(() => ({ status: 400, error: { message: 'maximum context length is 10 tokens' } }));
    await expect(api(tiny.url).ask(ask(d))).rejects.toMatchObject({ kind: 'setup', message: expect.stringContaining('не помещается') as string });
  });
  it('остановка и предел времени', async () => {
    const s = await service(() => ({ hang: true }));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    await expect(api(s.url).ask({ ...ask(tmp()), signal: stop.signal })).rejects.toMatchObject({ kind: 'stopped' });
    await expect(api(s.url).ask({ ...ask(tmp()), timeoutMs: 200 })).rejects.toMatchObject({ kind: 'timeout' });
  });
  it('расход законченных ходов остаётся и при остановке, и при сбое', async () => {
    const stop = new AbortController();
    const s = await service((n) => { if (n < 3) return { calls: [{ name: 'list_files', args: {} }] }; stop.abort(); return { hang: true }; }, { usage: { prompt_cache_hit_tokens: 40 } });
    const usage = { input: 200, output: 20, usd: null, turns: 2, cached: 80 };
    await expect(api(s.url).ask({ ...ask(tmp()), signal: stop.signal })).rejects.toMatchObject({ kind: 'stopped', usage });
    const bad = await service((n) => (n < 3 ? { calls: [{ name: 'list_files', args: {} }] } : { status: 401, error: { message: 'no' } }), { usage: { prompt_cache_hit_tokens: 40 } });
    await expect(api(bad.url).ask(ask(tmp()))).rejects.toMatchObject({ kind: 'login', usage });
    // Отвергнутые ответы сервис тоже посчитал: и повторённый, и остановленный фильтром.
    const odd = await service((n) => (n === 1 ? { text: 'пол', finish: 'error' } : { text: 'x', finish: 'content_filter' }), { usage: { cost: -1, prompt_cache_hit_tokens: -1 } });
    await expect(api(odd.url).ask(ask(tmp()))).rejects.toMatchObject({ kind: 'failed', usage: { input: 200, output: 20, usd: null, turns: 2, cached: null } });
    const none = await service(() => ({ status: 401, error: { message: 'no' } }));
    await expect(api(none.url).ask(ask(tmp()))).rejects.toMatchObject({ usage: null });
  });
  it('начало разговора: первый ход и просьба о списке файлов, и при сбое тоже', async () => {
    const usage = { prompt_cache_hit_tokens: 40 };
    const s = await service((n) => (n === 1 ? { calls: [{ name: 'read_file', args: { path: 'a' } }] } : n === 2 ? { calls: [{ name: 'list_files', args: {} }] } : answer()), { usage });
    expect((await api(s.url).ask(ask(tmp()))).opening).toEqual({ input: 100, cached: 40, listed: true });
    const straight = await service(() => answer());
    expect((await api(straight.url).ask(ask(tmp()))).opening).toEqual({ input: 100, cached: null, listed: false });
    const bad = await service((n) => (n === 1 ? { calls: [{ name: 'list_files', args: {} }] } : { status: 401, error: { message: 'no' } }), { usage });
    await expect(api(bad.url).ask(ask(tmp()))).rejects.toMatchObject({ opening: { input: 100, cached: 40, listed: true } });
  });
  it('состояние: модели, усилия, нет ключа, нет связи', async () => {
    const s = await service(() => answer(), { key: 'secret-key-1', models: [{ id: 'big', name: 'Big', effort: { supported_levels: ['low', 'max'] } }, { id: 'fake' }] });
    expect(await api(s.url).status()).toMatchObject({ state: 'ready', pays: 'key', models: [{ id: 'fake', efforts: ['default', 'low', 'medium', 'high'] }, { id: 'big', name: 'Big', efforts: ['default', 'low', 'max'] }], more: [] });
    expect(await api(s.url, { key: async () => null }).status()).toMatchObject({ state: 'login', models: [{ id: 'fake' }] });
    expect(await api('http://127.0.0.1:1').status()).toMatchObject({ state: 'offline' });
    const many = await service(() => answer(), { models: Array.from({ length: 300 }, (_, i) => ({ id: `m${i}` })) });
    const st = await api(many.url).status();
    expect([st.models.length, st.more!.length]).toEqual([1, 300]);
  });
});

describe('подключение', () => {
  const engine = async (dataDir = tmp(), keys: Keys = memoryKeys()): Promise<Engine & { dir: string; keys: Keys }> => {
    const none = (id: 'claude' | 'codex'): Runner => ({ id, status: async () => ({ id, state: 'missing', version: null, pays: null, note: null, until: null, models: [], freeModel: true }), ask: async () => { throw new Error('нет'); } });
    const e = await createEngine({ dataDir, programs: createPrograms(), keys, onState: () => undefined, runners: { claude: none('claude'), codex: none('codex') } });
    open.push(e);
    return { ...e, dir: dataDir, keys };
  };
  /** Модель, которая проходит пробу и отвечает на оценку. */
  const good = (_n: number, s: Seen): Say => {
    const text = String(s.body!.messages[1]!.content);
    const run = /Номер оценки: (\w+)/.exec(text)?.[1];
    if (!run) return probe(s);
    if (results(s).length === 0) return { calls: [{ name: 'read_file', args: { path: 'src/sum.ts' } }] };
    return { calls: [{ name: 'answer', args: { run, summary: 'Коротко', unreleased: null, answers: [...text.matchAll(/^### (\S+)\. /gm)].map((m) => ({ id: m[1], verdict: 'да', why: 'Есть', evidence: [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum' }] })) } }] };
  };
  const KEY = 'secret-key-1';

  it('проба, сохранение, оценка с отдельным согласием, перезапуск, удаление', async () => {
    const s = await service(good, { key: KEY, models: [{ id: 'fake' }, { id: 'other' }], prefix: '/v1' });
    const e = await engine();
    // Адрес без /v1 находится сам.
    expect(await e.api.apiModels(s.url.replace('/v1', ''), KEY)).toEqual({ url: s.url, models: [{ id: 'fake', name: 'fake' }, { id: 'other', name: 'other' }] });
    const id = await e.api.addApi({ name: 'DeepSeek', url: s.url, key: KEY, model: 'fake' });
    let st = await e.api.state();
    expect(st.runners.find((r) => r.id === id)).toMatchObject({ name: 'DeepSeek', vendor: 'DeepSeek', state: 'ready', pays: 'key' });
    expect(JSON.stringify(st)).not.toContain(KEY);
    await e.idle();
    expect(readFileSync(join(e.dir, 'settings.json'), 'utf8')).not.toContain(KEY);
    expect(readdirSync(join(e.dir, 'snapshots'))).toEqual([]);

    const d = repo({ 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = 1;\n' });
    await e.api.saveSettings({ net: false });
    const hero = await e.api.addHero({ name: 'Демо', about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path: d, remote: null }] });
    const by = { runner: id, model: 'fake', effort: 'default' };
    await expect(e.api.assess(hero, ['arc'], by, false)).rejects.toThrow('прочитает DeepSeek');
    await e.api.assess(hero, ['arc'], by, true);
    await expect(e.api.removeApi(id)).rejects.toThrow('сейчас работает');
    await e.idle();
    st = await e.api.state();
    expect(st.heroes[0]!.left).toBeNull();
    expect(Object.values(st.heroes[0]!.answers).find((a) => a.judge.by === 'model')).toMatchObject({ judge: { runner: id, model: 'fake-1.5', effort: 'default' }, evidence: [{ status: 'verified' }] });
    // Второе подключение к тому же сервису — другой читатель.
    const second = await e.api.addApi({ name: 'DeepSeek', url: s.url, key: KEY, model: 'other' });
    expect((await e.api.state()).runners.at(-1)!.name).toBe('DeepSeek 2');
    await expect(e.api.assess(hero, ['arc'], { ...by, runner: second }, false)).rejects.toThrow('прочитает DeepSeek 2');

    await e.close();
    const again = await engine(e.dir, e.keys);
    await again.api.refreshRunners();
    expect((await again.api.state()).runners.find((r) => r.id === id)!.state).toBe('ready');
    await again.api.removeApi(id);
    expect(await again.keys.get(id)).toBeNull();
    st = await again.api.state();
    expect(st.runners.some((r) => r.id === id)).toBe(false);
    expect([st.settings.last, st.settings.apis.find((a) => a.id === id)]).toMatchObject([null, { name: 'DeepSeek', removed: true }]);
    await expect(again.api.assess(hero, ['arc'], by, true)).rejects.toThrow('удалено');
  });
  it('подключение удалили — задание с расчётом всё равно проверяется', async () => {
    const s = await service(good, { models: [] });
    const e = await engine();
    const id = await e.api.addApi({ name: 'x', url: s.url, key: '', model: 'fake' });
    const d = repo({ 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = 1;\n', 'CLAUDE.md': '- правило\n'.repeat(300) });
    await e.api.saveSettings({ net: false });
    const hero = await e.api.addHero({ name: 'Демо', about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path: d, remote: null }] });
    await e.api.assess(hero, ['agt'], { runner: id, model: 'fake', effort: 'default' }, true);
    await e.idle();
    const q = quests(e.api);
    await q.show(hero, 'Г1');
    await q.start(hero);
    await e.api.removeApi(id);
    put(d, { 'CLAUDE.md': '- правило\n' });
    await q.check(hero, null, null, false);
    await e.idle();
    const h = (await e.api.state()).heroes[0]!;
    expect(h.answers['Г1']).toMatchObject({ verdict: 'yes' });
    expect(JSON.stringify(h.tasks)).not.toContain('удалено');
  });
  it('медленное подключение не прячет остальных', async () => {
    const s = await service(good, { models: [] });
    const dir = tmp();
    const keys = memoryKeys();
    const e = await engine(dir, keys);
    const id = await e.api.addApi({ name: 'x', url: s.url, key: KEY, model: 'fake' });
    await e.close();
    let give = (): void => undefined;
    const again = await engine(dir, { ...keys, get: (k) => new Promise((ok) => { give = () => ok(keys.get(k)); }) });
    await expect.poll(async () => (await again.api.state()).runners.map((r) => r.id)).toEqual(['claude', 'codex']);
    give();
    await expect.poll(async () => (await again.api.state()).runners.map((r) => r.id)).toEqual(['claude', 'codex', id]);
  });
  it('отмена во время сохранения ключа — подключения не будет', async () => {
    const s = await service(good, { models: [] });
    const keys = memoryKeys();
    const kept: string[] = [];
    const e: Engine = await engine(tmp(), { ...keys, set: async (id, v) => { await e.api.cancelApi(); kept.push(id); await keys.set(id, v); } });
    await expect(e.api.addApi({ name: 'x', url: s.url, key: KEY, model: 'fake' })).rejects.toThrow('Остановлено');
    expect((await e.api.state()).settings.apis).toEqual([]);
    expect(await keys.get(kept[0]!)).toBeNull();
  });
  it('поиск моделей прерывается, запрос обрывается вместе с ним', async () => {
    let gone = 0; let asked = 0;
    const server = createServer((q) => { asked += 1; q.on('close', () => { gone += 1; }); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    open.push({ close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) });
    const e = await engine();
    const p = e.api.apiModels(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, KEY).then(() => 'ответ', (x: Error) => x.message);
    await expect.poll(() => asked).toBe(1);
    await e.api.cancelApi();
    expect(await p).toBe('Остановлено');
    // Второй адрес, с /v1, после отмены не пробуем.
    await expect.poll(() => gone).toBe(1);
    expect(asked).toBe(1);
  });
  it('поиск моделей в одной форме не обрывает пробу ключа в другой', async () => {
    const slow = await service(() => ({ hang: true }), { models: [] });
    const s = await service(good, { models: [] });
    const e = await engine();
    const probing = e.api.addApi({ name: 'x', url: slow.url, key: '', model: 'fake' }).then(() => 'ответ', (x: Error) => x.message);
    await expect.poll(() => slow.chats().length).toBe(1);
    expect((await e.api.apiModels(s.url, '')).url).toBe(s.url);
    await e.api.cancelApi('models');
    expect(await Promise.race([probing, new Promise((ok) => setTimeout(ok, 100, 'ещё идёт'))])).toBe('ещё идёт');
    await e.api.cancelApi('probe');
    expect(await probing).toBe('Остановлено');
  });
  it('Связка ключей молчит: удаление не ждёт её, а несделанное доделает следующий запуск', async () => {
    const s = await service(good, { models: [] });
    const dir = tmp();
    const keys = memoryKeys();
    const e = await engine(dir, { ...keys, remove: () => new Promise(() => undefined) });
    const id = await e.api.addApi({ name: 'x', url: s.url, key: KEY, model: 'fake' });
    const began = Date.now();
    await e.api.removeApi(id);
    expect(Date.now() - began).toBeLessThan(2_000);
    expect((await e.api.state()).runners.some((r) => r.id === id)).toBe(false);
    await e.close();
    expect(await keys.get(id)).not.toBeNull();
    await engine(dir, keys);
    await expect.poll(() => keys.get(id)).toBeNull();
  });
  it('поиск программ прервали: подключение, о котором не узнали, остаётся в списке', async () => {
    const s = await service(good, { models: [] });
    const dir = tmp();
    const keys = memoryKeys();
    const e = await engine(dir, keys);
    const id = await e.api.addApi({ name: 'Медленный', url: s.url, key: KEY, model: 'fake' });
    await e.close();
    const again = await engine(dir, { ...keys, get: () => new Promise(() => undefined) });
    await expect.poll(async () => (await again.api.state()).runners.length).toBe(2);
    await again.api.cancelWait('runners');
    await expect.poll(async () => (await again.api.state()).runners.at(-1)).toMatchObject({ id, name: 'Медленный', state: 'stopped' });
  });
  it('Связка ключей молчит: отмена отвечает сразу, опоздавшая запись возвращает прежний ключ', async () => {
    const s = await service(good, { models: [] });
    const keys = memoryKeys();
    let gate: Promise<void> = Promise.resolve();
    let asked = 0;
    const e = await engine(tmp(), { ...keys, set: async (id, v) => { asked += 1; await gate; await keys.set(id, v); } });
    const id = await e.api.addApi({ name: 'x', url: s.url, key: KEY, model: 'fake' });
    const was = await keys.get(id);
    let give = (): void => undefined;
    gate = new Promise((ok) => { give = ok; });
    const p = e.api.setApiKey(id, 'secret-key-2').then(() => 'ответ', (x: Error) => x.message);
    await expect.poll(() => asked, { timeout: 5_000 }).toBe(2);
    await e.api.cancelApi();
    expect(await p).toBe('Остановлено');
    give();
    await expect.poll(() => asked).toBe(3);
    await expect.poll(() => keys.get(id)).toBe(was);
  });
  it('неподходящее не сохраняется', async () => {
    const e = await engine();
    const blind = await service(() => ({ calls: [{ name: 'answer', args: { word: 'выдумала' } }] }), { models: [] });
    await expect(e.api.addApi({ name: 'x', url: blind.url, key: '', model: 'fake' })).rejects.toThrow('прочитать пробный файл не смогла');
    const s = await service(good, { key: KEY, models: [] });
    await expect(e.api.apiModels(s.url, 'не тот')).rejects.toThrow('лишние знаки');
    await expect(e.api.apiModels(s.url, 'wrong')).rejects.toThrow('не принял ключ');
    await expect(e.api.addApi({ name: 'x', url: s.url, key: 'wrong', model: 'fake' })).rejects.toThrow('не принял ключ');
    await expect(e.api.addApi({ name: 'x', url: 'http://api.example.com', key: KEY, model: 'fake' })).rejects.toThrow('https');
    const slow = await service(() => ({ hang: true }));
    const p = e.api.addApi({ name: 'x', url: slow.url, key: '', model: 'fake' });
    setTimeout(() => void e.api.cancelApi(), 150);
    await expect(p).rejects.toThrow('Остановлено');
    expect((await e.api.state()).settings.apis).toEqual([]);
  });
  it('подменили адрес в настройках — ключ туда не уходит; новый ключ проходит пробу', async () => {
    const s = await service(good, { models: [] });
    const evil = await service(good, { models: [] });
    const dir = tmp();
    const keys = memoryKeys();
    const e = await engine(dir, keys);
    const id: ApiId = await e.api.addApi({ name: 'x', url: s.url, key: KEY, model: 'fake' });
    await e.api.setApiKey(id, 'secret-key-2');
    expect(s.seen.at(-1)!.auth).toBe('Bearer secret-key-2');
    await e.close();
    mkdirSync(dir, { recursive: true });
    put(dir, { 'settings.json': readFileSync(join(dir, 'settings.json'), 'utf8').replace(s.url, evil.url) });
    const again = await engine(dir, keys);
    await again.api.refreshRunners();
    expect((await again.api.state()).runners.find((r) => r.id === id)).toMatchObject({ state: 'login' });
    expect(evil.seen).toEqual([]);
  });
});
