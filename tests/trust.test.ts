import tls from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../src/app/engine.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { getJson, urlAnswers } from '../src/platform/net.ts';
import { certFault, trusted, trustSystem } from '../src/platform/trust.ts';
import { createApi } from '../src/runners/api.ts';
import { listModels, turn } from '../src/runners/apiWire.ts';
import { RunnerError } from '../src/runners/types.ts';
import { W } from '../src/runners/words/index.ts';
import { createGithub } from '../src/sources/github.ts';
import { makeCert, type Cert } from './certs.ts';
import { fakeApi, type FakeApi } from './fakeApi.ts';
import { tmp } from './helpers.ts';

const usual = tls.getCACertificates('default');
const open: FakeApi[] = [];
afterEach(async () => { tls.setDefaultCACertificates(usual); delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; vi.restoreAllMocks(); vi.unstubAllGlobals(); await Promise.all(open.splice(0).map((s) => s.close())); });

const KEY = 'secret-key-tls-1';
const serve = async (tlsOf: Cert): Promise<FakeApi> => { const s = await fakeApi(() => ({ text: 'да' }), { tls: tlsOf, models: [{ id: 'm' }] }); open.push(s); return s; };
const link = (s: FakeApi) => ({ name: 'Мой', url: s.url, key: KEY });
const soon = (): AbortSignal => AbortSignal.timeout(10_000);
const models = (s: FakeApi): Promise<unknown> => listModels(link(s), soon()).catch((e: unknown) => e);

describe('сертификат сервиса', () => {
  const root = makeCert('root', { authority: true });
  const BAD = [
    ['unknown', makeCert('self')], ['issuer', makeCert('leaf', { by: root })], ['expired', makeCert('old', { from: -9, to: -2 })],
    ['early', makeCert('future', { from: 2, to: 9 })], ['name', makeCert('other', { host: 'DNS:other.test' })],
  ] as const;

  it('каждый отказ называет свою причину, запрос и ключ на сервер не уходят, повторов нет', async () => {
    for (const [why, cert] of BAD) {
      // Срок и имя сверяются и у тех, кому Mac доверяет.
      await trustSystem(async () => (['expired', 'early', 'name'].includes(why) ? [cert.cert] : []));
      const s = await serve(cert);
      const said = { kind: 'setup', message: W.service.cert[why]('Мой') };
      expect([why, await models(s)]).toMatchObject([why, said]);
      // Повторил бы — ждал бы минуту.
      expect([why, await turn(link(s), { model: 'm', messages: [] }, soon(), 'x', () => undefined, [60_000]).catch((e: unknown) => e)]).toMatchObject([why, said]);
      expect([why, s.seen]).toEqual([why, []]);
    }
  });
  it('кому доверяет Mac, тому доверяем и мы: сам сертификат или центр, который его выдал', async () => {
    await trustSystem(async () => [BAD[0][1].cert, root.cert]);
    for (const i of [0, 1] as const) expect(await models(await serve(BAD[i][1]))).toMatchObject([{ id: 'm' }]);
  });
  it('переменная, которая выключает проверку, ничего не открывает и запущенным программам не достаётся', async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    const read = trustSystem(async () => []);
    // Убрана сразу, а не когда ответит Mac: программы могут запустить раньше.
    expect(process.env).not.toHaveProperty('NODE_TLS_REJECT_UNAUTHORIZED');
    await read;
    const s = await serve(BAD[0][1]);
    expect(await models(s)).toMatchObject({ kind: 'setup' });
    expect(s.seen).toEqual([]);
    expect(await createPrograms().env()).not.toHaveProperty('NODE_TLS_REJECT_UNAUTHORIZED');
  });
  it('хранилище не прочиталось — запись в журнал и прежнее доверие', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await trustSystem(async () => { throw new Error('нет доступа'); });
    await trusted();
    expect(said).toHaveBeenCalledOnce();
    // Порядок, переносы строк и повторы Node не держит.
    const set = (l: readonly string[]): string[] => [...new Set(l.map((x) => x.replace(/\s/g, '')))].sort();
    expect(set(tls.getCACertificates('default'))).toEqual(set(usual));
  });
  it('Mac ещё отвечает: запрос ждёт его, а не отказывает своему серверу; отменить можно и тогда', async () => {
    let answer!: (list: string[]) => void;
    void trustSystem(() => new Promise((ok) => { answer = ok; }));
    const s = await serve(BAD[0][1]);
    const [list, asked] = [models(s), getJson(`${s.url}/models`)];
    const stop = new AbortController();
    const stopped = getJson(`${s.url}/models`, { signal: stop.signal }).catch((e: unknown) => e);
    stop.abort();
    expect(await stopped).toBeInstanceOf(Error);
    expect(s.seen).toEqual([]);
    answer([BAD[0][1].cert]);
    expect(await list).toMatchObject([{ id: 'm' }]);
    expect(await asked).toBeTruthy();
  });
  it('срок запроса идёт после ответа Mac, а не вместе с ожиданием: подключение и GitHub не покажутся недоступными', async () => {
    const programs = { ...createPrograms(), find: async () => null };
    const e = await createEngine({ dataDir: tmp(), programs, onState: () => undefined });
    const jobs: Record<string, () => Promise<unknown>> = {
      состояние: () => createApi({ id: 'api-test1', name: 'С', url: 'https://1.1.1.1/v1', model: 'm', needsKey: true, key: async () => KEY }).status(),
      модели: () => e.api.apiModels('https://1.1.1.1/v1', KEY), GitHub: () => createGithub(programs, createGit(programs)).repo('https://github.com/o/r'), адрес: () => urlAnswers('https://1.1.1.1/'), сведения: () => getJson('https://1.1.1.1/'),
    };
    try {
      for (const [name, job] of Object.entries(jobs)) {
        let answer!: (list: string[]) => void;
        const read = trustSystem(() => new Promise((ok) => { answer = ok; }));
        const [web, clock] = [vi.fn(async () => new Response('{}')), vi.spyOn(AbortSignal, 'timeout')];
        vi.stubGlobal('fetch', web);
        const done = job().catch(() => undefined);
        await new Promise((ok) => setTimeout(ok, 30));
        // Единственный срок до ответа — у ожидания ключа.
        expect([name, web.mock.calls.length, clock.mock.calls.length]).toEqual([name, 0, name === 'состояние' ? 1 : 0]);
        answer([]);
        await Promise.all([read, done]);
        expect([name, web.mock.calls.length > 0, clock.mock.calls.length > (name === 'состояние' ? 1 : 0)]).toEqual([name, true, true]);
        clock.mockRestore();
      }
    } finally { await e.close(); }
  });
  it('Mac не ответил за минуту — запросы идут с обычным доверием, причина в журнале', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { expect(ms).toBe(60_000); return AbortSignal.abort(new Error('срок')); });
    await trustSystem(() => new Promise(() => undefined));
    await trusted();
    expect(said).toHaveBeenCalledOnce();
  });
  it('настоящее хранилище читает отдельный поток, свой оно не занимает', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const here = vi.spyOn(tls, 'getCACertificates');
    await trustSystem();
    expect(here).not.toHaveBeenCalledWith('system');
    expect(said).not.toHaveBeenCalled();
    const bare = (l: readonly string[]): string[] => l.map((x) => x.replace(/\s/g, ''));
    const now = new Set(bare(tls.getCACertificates('default')));
    expect(bare(tls.getCACertificates('system')).filter((x) => !now.has(x))).toEqual([]);
  }, 60_000);
  it('другой сбой сертификатом не называем', async () => {
    const s = await serve(BAD[0][1]);
    await s.close();
    open.length = 0;
    expect(await models(s)).toMatchObject({ kind: 'failed', message: W.service.noModels('Мой') });
    expect([certFault(new RunnerError('failed', 'x')), certFault(null), certFault({ code: 'CERT_HAS_EXPIRED' })]).toEqual([null, null, null]);
  });
});
