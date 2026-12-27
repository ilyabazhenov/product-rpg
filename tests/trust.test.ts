import tls from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrograms } from '../src/platform/programs.ts';
import { certFault, trustSystem } from '../src/platform/trust.ts';
import { listModels, turn } from '../src/runners/apiWire.ts';
import { RunnerError } from '../src/runners/types.ts';
import { W } from '../src/runners/words/index.ts';
import { makeCert, type Cert } from './certs.ts';
import { fakeApi, type FakeApi } from './fakeApi.ts';

const usual = tls.getCACertificates('default');
const open: FakeApi[] = [];
afterEach(async () => { tls.setDefaultCACertificates(usual); delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; vi.restoreAllMocks(); await Promise.all(open.splice(0).map((s) => s.close())); });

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
      trustSystem(() => (['expired', 'early', 'name'].includes(why) ? [cert.cert] : []));
      const s = await serve(cert);
      const said = { kind: 'setup', message: W.service.cert[why]('Мой') };
      expect([why, await models(s)]).toMatchObject([why, said]);
      // Повторил бы — ждал бы минуту.
      expect([why, await turn(link(s), { model: 'm', messages: [] }, soon(), 'x', () => undefined, [60_000]).catch((e: unknown) => e)]).toMatchObject([why, said]);
      expect([why, s.seen]).toEqual([why, []]);
    }
  });
  it('кому доверяет Mac, тому доверяем и мы: сам сертификат или центр, который его выдал', async () => {
    trustSystem(() => [BAD[0][1].cert, root.cert]);
    for (const i of [0, 1] as const) expect(await models(await serve(BAD[i][1]))).toMatchObject([{ id: 'm' }]);
  });
  it('переменная, которая выключает проверку, ничего не открывает и запущенным программам не достаётся', async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    trustSystem(() => []);
    const s = await serve(BAD[0][1]);
    expect(await models(s)).toMatchObject({ kind: 'setup' });
    expect(s.seen).toEqual([]);
    expect(await createPrograms().env()).not.toHaveProperty('NODE_TLS_REJECT_UNAUTHORIZED');
  });
  it('хранилище не прочиталось — запись в журнал и прежнее доверие', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    trustSystem(() => { throw new Error('нет доступа'); });
    expect(said).toHaveBeenCalledOnce();
    // Порядок, переносы строк и повторы Node не держит.
    const set = (l: readonly string[]): string[] => [...new Set(l.map((x) => x.replace(/\s/g, '')))].sort();
    expect(set(tls.getCACertificates('default'))).toEqual(set(usual));
  });
  it('другой сбой сертификатом не называем', async () => {
    const s = await serve(BAD[0][1]);
    await s.close();
    open.length = 0;
    expect(await models(s)).toMatchObject({ kind: 'failed', message: W.service.noModels('Мой') });
    expect([certFault(new RunnerError('failed', 'x')), certFault(null), certFault({ code: 'CERT_HAS_EXPIRED' })]).toEqual([null, null, null]);
  });
});
