import tls from 'node:tls';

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

/**
 * Доверять тем же серверам, что и Mac: сам Node хранилище системы не читает. Срок и имя он сверяет и у доверенных.
 * Переменную, которая выключает проверку, убираем: с ней ключ и код ушли бы кому угодно, а запущенные программы получили бы её от нас.
 * Звать до первого запроса. `system` подменяют тесты.
 */
export function trustSystem(system: () => string[] = () => tls.getCACertificates('system')): void {
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  try { tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...system()]); } catch (e) { console.error('Доверие Mac не прочиталось:', e); }
}
