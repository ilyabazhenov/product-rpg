/**
 * Сборка приложения для Mac с постоянной подписью.
 * Связка ключей узнаёт программу по подписи: с разовой каждая пересборка для неё чужая, и доступ к ключам API она спрашивает заново.
 * Сертификат берём у того, кто собирает, и в репозиторий не пишем. Нет его — подпись остаётся разовой, как в package.json.
 */
import { execFileSync } from 'node:child_process';

const known = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
const hash = ['Developer ID Application', 'Apple Development'].map((kind) => new RegExp(`\\b([0-9A-F]{40}) "${kind}:`).exec(known)?.[1]).find(Boolean);
if (!hash) console.warn('Сертификата для подписи нет: после каждой сборки Mac заново спросит доступ к ключам API');

execFileSync('node_modules/.bin/electron-builder', ['--mac', '--dir', '--publish', 'never', ...(hash ? [`-c.mac.identity=${hash}`, '-c.mac.timestamp=none'] : [])], { stdio: 'inherit' });
