import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from './helpers.ts';

export interface Cert { key: string; cert: string; /** Папка с файлами `key.pem` и `cert.pem`. */ dir: string }
const DAY = 86_400_000;
const stamp = (days: number): string => `${new Date(Date.now() + days * DAY).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`;

/**
 * Сертификат на время проверки, ключ живёт только во временной папке. Срок — в днях от нынешнего.
 * Через `openssl ca`: LibreSSL из macOS другим способом просроченный не делает, `req -days -1` молча даёт годный.
 */
export function makeCert(name: string, o: { host?: string; from?: number; to?: number; by?: Cert; authority?: boolean } = {}): Cert {
  const dir = tmp();
  const at = (f: string): string => join(dir, f);
  const run = (...a: string[]): void => { execFileSync('openssl', a, { cwd: dir, stdio: 'pipe' }); };
  writeFileSync(at('index.txt'), '');
  writeFileSync(at('serial'), `${Date.now().toString(16).padStart(16, '0')}\n`);
  writeFileSync(at('ca.cnf'), `[ca]\ndefault_ca=d\n[d]\ndatabase=${at('index.txt')}\nserial=${at('serial')}\nnew_certs_dir=${dir}\ndefault_md=sha256\npolicy=p\nx509_extensions=x\n[p]\ncommonName=supplied\n[x]\nbasicConstraints=critical,CA:${o.authority ? 'TRUE' : 'FALSE'}\nsubjectAltName=${o.host ?? 'IP:127.0.0.1'}\n[req]\ndistinguished_name=n\n[n]\n`);
  run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'csr.pem', '-subj', `/CN=${name}`, '-config', 'ca.cnf');
  run('ca', '-batch', '-notext', '-config', 'ca.cnf', '-in', 'csr.pem', '-out', 'cert.pem', '-startdate', stamp(o.from ?? -1), '-enddate', stamp(o.to ?? 2),
    ...(o.by ? ['-cert', join(o.by.dir, 'cert.pem'), '-keyfile', join(o.by.dir, 'key.pem')] : ['-selfsign', '-keyfile', 'key.pem']));
  return { dir, key: readFileSync(at('key.pem'), 'utf8'), cert: readFileSync(at('cert.pem'), 'utf8') };
}
