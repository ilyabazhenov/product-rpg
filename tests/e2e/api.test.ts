import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeCert } from '../certs.ts';
import { fakeApi, probe, results, type FakeApi, type Say, type Seen } from '../fakeApi.ts';
import { hero, launch, plan, project, seed, world, type Running } from './world.ts';

let open: Running | null = null;
let service: FakeApi | null = null;
afterEach(async () => { await open?.close().catch(() => undefined); await service?.close(); open = null; service = null; });

const KEY = 'secret-key-e2e-1';
const say = (_n: number, s: Seen): Say => {
  const text = String(s.body!.messages[1]!.content);
  const run = /Номер оценки: (\w+)/.exec(text)?.[1];
  if (!run) return probe(s);
  if (text.includes('Кто им пользуется:')) return { calls: [{ name: 'answer', args: { run, picks: [1] } }] };
  if (results(s).length === 0) return { calls: [{ name: 'read_file', args: { path: 'src/sum.ts' } }] };
  const ids = [...text.matchAll(/^### (\S+)\. /gm)];
  if (text.includes('Попробуй опровергнуть')) return { calls: [{ name: 'answer', args: { run, checks: ids.map((m) => ({ id: m[1], outcome: 'не нашёл', places: [{ file: 'src/sum.ts', what: 'сумма' }], why: 'Просмотрено' })) } }] };
  return { calls: [{ name: 'answer', args: { run, summary: 'Держится', answers: ids.map((m) => ({ id: m[1], verdict: 'да', why: 'Есть в коде', evidence: [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum' }] })) } }] };
};

describe('модель по API', () => {
  // В приложении BoringSSL, а у остальных тестов OpenSSL: отказ проверяем и здесь.
  it('сертификату не доверяем — форма говорит почему, ключ не уходит, даже если проверку выключили снаружи', async () => {
    const w = world('api-tls');
    plan(w, {});
    const dir = project(w, 'demo', { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = 1;\n' });
    seed(w, [hero('demo', { name: 'Демо', sources: [{ id: 'src-demo', kind: 'folder', path: dir, remote: null }] })]);
    const r = open = await launch(w, { width: 900, height: 600, env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
    const button = (name: string) => r.page.getByRole('button', { name, exact: true }).first();
    await r.page.getByText('Демо').first().click();
    await button('Изучить').click();
    await button('Подключить модель по API').click();
    await button('Другой').click();
    await r.page.getByLabel('Ключ API').fill(KEY);
    const root = makeCert('root', { authority: true });
    for (const [text, cert] of [['Mac не доверяет сертификату', makeCert('self')], ['Mac не знает, кто выдал сертификат', makeCert('leaf', { by: root })], ['просрочен', makeCert('old', { from: -9, to: -2 })]] as const) {
      service = await fakeApi(say, { key: KEY, models: [{ id: 'deep-1' }], tls: cert });
      await r.page.getByLabel('Адрес').fill(service.url);
      await button('Дальше').click();
      await r.page.getByText(text).waitFor({ timeout: 10_000 });
      if (process.env.PRPG_SHOTS) await r.page.screenshot({ path: join(process.env.PRPG_SHOTS, `tls-${text.slice(0, 12)}.png`) });
      expect([text, service.seen]).toEqual([text, []]);
      await service.close();
      service = null;
    }
  });
  it('подключить в окне → оценить → перезапустить → удалить; ключ на диске зашифрован', async () => {
    service = await fakeApi(say, { key: KEY, models: [{ id: 'deep-1', name: 'Deep One' }, { id: 'deep-2' }] });
    const w = world('api');
    plan(w, {});
    const dir = project(w, 'demo', { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = 1;\n' });
    seed(w, [hero('demo', { name: 'Демо', sources: [{ id: 'src-demo', kind: 'folder', path: dir, remote: null }] })]);
    let r = open = await launch(w, { width: 900, height: 700 });
    const button = (name: string) => r.page.getByRole('button', { name, exact: true }).first();
    const shot = async (n: string): Promise<void> => { if (process.env.PRPG_SHOTS) await r.page.screenshot({ path: join(process.env.PRPG_SHOTS, `${n}.png`) }); };
    await r.page.getByText('Демо').first().click();
    await button('Изучить').click();
    await button('Подключить модель по API').click();
    await shot('1-preset');
    // Ключ обязателен у известного сервиса.
    expect(await button('Дальше').isDisabled()).toBe(true);
    await button('Другой').click();
    await r.page.getByLabel('Адрес').fill(service.url);
    await r.page.getByLabel('Название').fill('DeepSeek');
    await r.page.getByLabel('Ключ API').fill('wrong-key');
    await button('Дальше').click();
    await r.page.getByText('не принял ключ').waitFor();
    await shot('2-error');
    await r.page.getByLabel('Ключ API').fill(KEY);
    await button('Дальше').click();
    await button('Deep One').click();
    await shot('3-model');
    await button('Проверить и подключить').click();
    // Новое подключение сразу выбрано, согласие спрашиваем о нём.
    await r.page.locator('.pr-runner.is-on').filter({ hasText: 'DeepSeek' }).waitFor({ timeout: 20_000 });
    await shot('4-picked');
    expect(await button('Начать оценку').isDisabled()).toBe(true);
    await r.page.locator('.pr-check').filter({ hasText: 'прочитает DeepSeek' }).locator('input').check();
    await button('Начать оценку').click();
    await expect.poll(async () => (await r.page.evaluate(() => window.prpg.call('state'))).heroes[0]!.assessedAt, { timeout: 60_000 }).not.toBeNull();
    await expect.poll(async () => (await r.page.evaluate(() => window.prpg.call('state'))).jobs.length, { timeout: 60_000 }).toBe(0);
    const st = await r.page.evaluate(() => window.prpg.call('state'));
    expect(st.heroes[0]!.left).toBeNull();
    expect(Object.values(st.heroes[0]!.answers).some((a) => a.judge.by === 'model' && a.judge.model === 'fake-1.5' && a.verdict === 'yes')).toBe(true);
    expect(JSON.stringify(st)).not.toContain(KEY);
    for (const f of ['settings.json', 'keys.json', 'heroes/hero-demo.json']) expect(readFileSync(join(w.data, f), 'utf8'), f).not.toContain(KEY);

    await r.close();
    r = open = await launch(w, { width: 900, height: 700 });
    await button('Настройки').click();
    const row = r.page.locator('.pr-source').filter({ hasText: 'DeepSeek' });
    // Ключ открылся и после перезапуска.
    await row.getByText('Вход по ключу').waitFor({ timeout: 20_000 });
    await shot('5-settings');
    await row.getByRole('button', { name: 'Сменить ключ' }).click();
    await r.page.getByLabel('Новый ключ DeepSeek').fill('wrong-key');
    await row.getByRole('button', { name: 'Сохранить' }).click();
    await row.getByText('не принял ключ').waitFor();
    await shot('6-key');
    await row.getByRole('button', { name: 'Отменить' }).click();
    await row.getByRole('button', { name: 'Удалить' }).click();
    await shot('7-remove');
    await row.getByRole('button', { name: 'Удалить' }).click();
    await row.waitFor({ state: 'detached' });
    expect(JSON.parse(readFileSync(join(w.data, 'keys.json'), 'utf8'))).toEqual({ version: 1, keys: {} });
    expect(existsSync(join(w.data, 'keys.json.bak'))).toBe(false);
  });
});
