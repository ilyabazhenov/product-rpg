import tls from 'node:tls';
import { Worker } from 'node:worker_threads';
import { until } from './until.ts';

/** Чем не подошёл сертификат сервера. `issuer` — его выдал центр, которого Mac не знает, или сервер прислал не всю цепочку. */
export type CertFault = 'unknown' | 'issuer' | 'expired' | 'early' | 'name';
const FAULTS: Partial<Record<string, CertFault>> = {
  DEPTH_ZERO_SELF_SIGNED_CERT: 'unknown', CERT_UNTRUSTED: 'unknown',
  SELF_SIGNED_CERT_IN_CHAIN: 'issuer', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'issuer', UNABLE_TO_GET_ISSUER_CERT: 'issuer', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'issuer',
  CERT_HAS_EXPIRED: 'expired', CERT_NOT_YET_VALID: 'early', ERR_TLS_CERT_ALTNAME_INVALID: 'name',
};

/** Отказ из-за сертификата; null — запрос не прошёл по другой причине. `fetch` прячет настоящую ошибку в `cause`. */
export function certFault(e: unknown): CertFault | null {
  for (let at = e, deep = 0; at instanceof Error && deep < 4; at = at.cause, deep += 1) {
    const fault = FAULTS[String((at as { code?: unknown }).code)];
    if (fault) return fault;
  }
  return null;
}

/** Сертификаты Mac. Часть из них macOS сверяет по сети, на это уходит до 15 секунд, и всё это время вызов держит свой поток: читаем в отдельном. */
const fromMac = (): Promise<string[]> => new Promise((ok, no) => {
  const w = new Worker("require('node:worker_threads').parentPort.postMessage(require('node:tls').getCACertificates('system'))", { eval: true });
  w.once('message', ok).once('error', no).once('exit', () => no(new Error('поток закрылся без ответа')));
  w.unref();
});

/** Дольше Mac не ждём: дальше доверяем только обычному списку, а не держим все запросы. */
const MAC_MS = 60_000;
/** Пока Mac не ответил, здесь его ожидание. */
let reading: Promise<void> | null = null;

/**
 * Доверять тем же серверам, что и Mac: сам Node хранилище системы не читает. Срок и имя он сверяет и у доверенных.
 * Переменную, которая выключает проверку, убираем сразу: с ней ключ и код ушли бы кому угодно, а запущенные программы получили бы её от нас.
 * Звать до первого запроса, ждать не нужно: запросы сами ждут `trusted`. `system` подменяют тесты.
 */
export function trustSystem(system: () => Promise<string[]> = fromMac): Promise<void> {
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  const now: Promise<void> = (async () => {
    try { const mac = await until(system(), AbortSignal.timeout(MAC_MS)); tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...mac]); } catch (e) { console.error('Доверие Mac не прочиталось:', e); }
  })().finally(() => { if (reading === now) reading = null; });
  reading = now;
  return now;
}

/** Ждать перед каждым своим запросом в сеть, до того как пошёл его срок: раньше ответа Mac сервер с сертификатом компании показался бы чужим. */
export async function trusted(signal?: AbortSignal): Promise<void> {
  if (reading) await (signal ? until(reading, signal) : reading);
}
