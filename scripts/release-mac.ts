/**
 * Сборка, которая обновляет себя сама: hardened runtime, zip для обновлятора, dmg для человека, лента `latest-mac.yml`.
 *
 *   npm run release:mac                       — выпуск в `release/publish`: номер из package.json, лента GitHub, нотаризация Apple. Сам ничего не публикует.
 *   node scripts/release-mac.ts ready         — хватает ли всего для выпуска. Ничего не собирает.
 *   node scripts/release-mac.ts trial <версия> <адрес ленты | github> <папка> [--dmg] [--foreign] [--notarize]
 *
 * Пробная сборка живёт отдельно от настоящей: свои номер, имя, папка данных, ключ в Связке и кеш загрузок. Окна и иконки в Доке у неё нет.
 * `--foreign` подписывает её разовой подписью: так выглядит подменённое обновление, Mac обязан его отвергнуть.
 *
 * Файлы появляются в папке, только когда прошли все проверки: недоделанный выпуск не спутать с готовым.
 * Доступ к Apple лежит в Связке ключей под именем `productrpg-notary` (другое — в `APPLE_KEYCHAIN_PROFILE`).
 * Создаёт его владелец: `xcrun notarytool store-credentials productrpg-notary`. Скрипт знает только имя.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, type Configuration } from 'electron-builder';
import { newer } from '../src/main/updates.ts';

const [mode, ...rest] = process.argv.slice(2);
if (mode !== 'trial' && mode !== 'release' && mode !== 'ready') throw new Error('Нужен режим: release, ready или trial');
const trial = mode === 'trial';
const flags = rest.filter((x) => x.startsWith('--'));
const odd = flags.filter((x) => !trial || !['--dmg', '--foreign', '--notarize'].includes(x));
if (odd.length) throw new Error(`Непонятные параметры: ${odd.join(' ')}`);
const own = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; build: Configuration };
const [version, feed, out] = trial ? rest.filter((x) => !x.startsWith('--')) : [own.version, 'github', 'release/publish'];
if (!version || !/^\d+\.\d+\.\d+$/.test(version) || !feed || !(feed === 'github' || URL.canParse(feed)) || !out) throw new Error('Нужны версия вида 1.2.3, адрес ленты или github и папка');

/** Ответ целиком: `spctl` и `codesign` пишут его в поток ошибок и при успехе. */
function run(command: string, ...args: string[]): { ok: boolean; text: string; out: string } {
  const r = spawnSync(command, args, { encoding: 'utf8' });
  return { ok: r.status === 0, text: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() || String(r.error ?? ''), out: (r.stdout ?? '').trim() };
}
const must = (ok: boolean, what: string): void => { if (!ok) throw new Error(what); };

const foreign = flags.includes('--foreign');
const notarize = !trial || flags.includes('--notarize');
must(!(foreign && notarize), 'Чужую подпись Apple не примет');
must(!trial || feed !== 'github' || newer(own.version, version), `Номер пробного выпуска должен быть ниже ${own.version}: иначе настоящие копии примут его за новую версию`);
// Обновление Mac примет, только если новая версия подписана тем же, что и старая. Для выпуска годится лишь Developer ID.
const found = [...run('/usr/bin/security', 'find-identity', '-v', '-p', 'codesigning').out.matchAll(/\b([0-9A-F]{40}) "Developer ID Application:.*\((\w+)\)"/g)];
const hash = found[0]?.[1];
must(new Set(found.map((m) => m[2])).size < 2, 'В Связке ключей сертификаты разных команд: старые копии примут обновление только от своей');
must(hash !== undefined || foreign, 'Нет сертификата Developer ID Application: без него программа не сможет себя обновить');

// Без доступа к Apple electron-builder лишь предупреждает и собирает дальше. Узнали бы об этом от первого пользователя.
const profile = process.env.APPLE_KEYCHAIN_PROFILE || 'productrpg-notary';
if (notarize) {
  const r = run('/usr/bin/xcrun', 'notarytool', 'history', '--keychain-profile', profile);
  must(r.ok, `Доступ к нотаризации «${profile}» не работает. Создайте его: xcrun notarytool store-credentials ${profile}\n${r.text}`);
  // Эти переменные electron-builder взял бы раньше профиля, и проверили бы мы не тот доступ.
  for (const k of ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID', 'APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER', 'APPLE_KEYCHAIN']) delete process.env[k];
  process.env.APPLE_KEYCHAIN_PROFILE = profile;
}
if (!trial) {
  const r = run('/usr/bin/git', 'status', '--porcelain');
  must(r.ok, 'Выпуск собираем только из репозитория: иначе не узнать, из какого кода он сделан');
  must(r.out === '', `Есть незакоммиченные правки: выпуск разошёлся бы с открытым кодом\n${r.out}`);
  const there = run('/usr/bin/git', 'ls-remote', 'origin', 'refs/heads/main', `refs/tags/v${version}`);
  must(there.ok, `GitHub не ответил: ${there.text}`);
  must(there.out.includes(`${run('/usr/bin/git', 'rev-parse', 'HEAD').out}\trefs/heads/main`), 'Этого коммита нет на вершине main в GitHub: сначала отправьте его');
  must(!there.out.includes('refs/tags/'), `Версия ${version} уже выпускалась: поднимите номер в package.json`);
}
if (mode === 'ready') { console.log('Сертификат, доступ к Apple и репозиторий в порядке'); process.exit(0); }
// Выпуск собираем из того, что сейчас в репозитории: прежняя `dist` могла остаться от другого коммита.
if (!trial) execFileSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
must(existsSync('dist/main/index.cjs'), 'Сначала npm run build');

const NAME = trial ? 'ProductRPG Trial' : 'ProductRPG';
const IMAGE = trial ? 'product-rpg-trial.dmg' : 'ProductRPG.dmg';
const ready = resolve(out);
/** Собираем рядом, а не в `release/mac-arm64`: оттуда обычно запущена своя сборка, и файлы пропали бы у неё из-под ног. */
const output = `${ready}.build`;
rmSync(output, { recursive: true, force: true });
// Прошлые файлы убираем сразу: сорвётся новая сборка — старые не примут за неё.
for (const f of existsSync(ready) ? readdirSync(ready) : []) if (/^(ProductRPG|product-rpg-trial)[\w.-]*\.(dmg|zip|blockmap)$|^latest-mac\.yml$/.test(f)) rmSync(join(ready, f));
const zip = { target: 'zip', arch: ['arm64' as const] };
const dmg = !trial || flags.includes('--dmg');
await build({
  publish: 'never',
  config: {
    ...own.build, directories: { ...own.build.directories, output },
    ...(trial ? { appId: 'app.productrpg.trial', productName: NAME, extraMetadata: { name: 'product-rpg-trial', productName: NAME, version } } : {}),
    publish: feed === 'github' ? { provider: 'github', owner: 'ilyabazhenov', repo: 'product-rpg' } : { provider: 'generic', url: feed },
    mac: {
      // GitHub меняет пробелы в именах файлов, и лента перестала бы их находить.
      ...own.build.mac, artifactName: trial ? 'product-rpg-trial-${version}-mac.${ext}' : 'ProductRPG-${version}-mac.${ext}',
      target: dmg ? [zip, { target: 'dmg', arch: ['arm64'] }] : [zip], identity: foreign ? '-' : hash!, timestamp: notarize ? undefined : 'none',
      // Без иконки в Доке. Окно пробной сборки прячет `src/main/index.ts` — по имени программы.
      ...(trial ? { extendInfo: { ...(own.build.mac?.extendInfo as Record<string, unknown> | undefined), LSUIElement: true } } : {}),
      hardenedRuntime: true, entitlements: 'build/entitlements.plist', entitlementsInherit: 'build/entitlements.plist', notarize,
    },
    // Обновлятор берёт zip. DMG в ленте не нужен: билет Apple меняет его уже после сборки, и сумма бы не сошлась.
    dmg: { artifactName: IMAGE, writeUpdateInfo: false, sign: notarize },
  },
});

/**
 * Обновлятор сравнивает этот номер с версией ядра, а не macOS: у macOS 13 ядро 22. Без него Mac со старой системой
 * сам поставил бы версию, которая на нём не запустится, и починить её было бы уже нечем.
 */
const OLDEST = { macos: '13.0', kernel: '22.0.0' };
appendFileSync(join(output, 'latest-mac.yml'), `minimumSystemVersion: ${OLDEST.kernel}\n`);

/** Собранное сверяем сразу: без любого из этого обновление или первая установка молча не работают. */
function checkApp(app: string): void {
  must(existsSync(join(app, 'Contents/Resources/app-update.yml')), 'Внутри нет адреса ленты app-update.yml');
  // Сменится номер программы — установленные копии обновление не примут.
  const id = run('/usr/bin/plutil', '-extract', 'CFBundleIdentifier', 'raw', join(app, 'Contents/Info.plist')).out;
  must(id === (trial ? 'app.productrpg.trial' : 'app.productrpg.desktop'), `Не тот номер программы: ${id}`);
  const needs = run('/usr/bin/plutil', '-extract', 'LSMinimumSystemVersion', 'raw', join(app, 'Contents/Info.plist')).out;
  must(needs === OLDEST.macos, `Программе нужна macOS ${needs}, а обновление и README обещают ${OLDEST.macos}: поправьте OLDEST и тексты`);
  const r = run('/usr/bin/codesign', '--verify', '--deep', '--strict', app);
  must(r.ok, `Подпись не сходится: ${r.text}`);
  const helpers = join(app, 'Contents/Frameworks');
  for (const x of [app, ...readdirSync(helpers).filter((f) => f.endsWith('.app')).map((f) => join(helpers, f))]) {
    const rights = [...run('/usr/bin/codesign', '-d', '--entitlements', '-', '--xml', x).text.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
    must(rights.join() === 'com.apple.security.cs.allow-jit', `Лишние или пропавшие права у ${x}: ${rights.join(', ') || 'нет ни одного'}`);
  }
  // Эту программу запускают агенты. Путь к ней лежит в их настройках, а собирает её swiftc: версию macOS он взял бы от этого Mac.
  const agent = join(app, 'Contents/MacOS/productrpg-mcp');
  must(existsSync(join(app, 'Contents/Resources/LICENSES.libraries.txt')), 'Внутри нет списка лицензий библиотек');
  must(existsSync(agent) && existsSync(join(app, 'Contents/Resources/mcp.json')), 'Внутри нет productrpg-mcp или mcp.json: агенты не подключатся');
  must(run('/usr/bin/codesign', '--verify', '--strict', agent).ok, 'Подпись productrpg-mcp не сходится');
  must(/minos 13\.0\b/.test(run('/usr/bin/xcrun', 'vtool', '-show-build', agent).text), 'productrpg-mcp собрана не для macOS 13');
  if (notarize) accepted(app, '--type', 'execute');
}
/** Mac откроет скачанное без вопросов, и без сети тоже: билет Apple вшит в сам файл. */
function accepted(file: string, ...how: string[]): void {
  const r = run('/usr/sbin/spctl', '--assess', '-vv', ...how, file);
  must(r.ok && r.text.includes('source=Notarized Developer ID'), `Mac не откроет ${file}: ${r.text}`);
  const ticket = run('/usr/bin/xcrun', 'stapler', 'validate', file);
  must(ticket.ok, `Билет Apple не вшит в ${file}: ${ticket.text}`);
}

must(readFileSync(join(output, 'latest-mac.yml'), 'utf8').startsWith(`version: ${version}\n`), 'В ленте latest-mac.yml не та версия');
const archive = readdirSync(output).find((f) => f.endsWith(`-${version}-mac.zip`));
must(archive !== undefined, 'Нет zip для обновления');
const place = mkdtempSync(join(tmpdir(), 'prpg-release-'));
try {
  // Смотрим на то, что получит человек, а не на папку сборки.
  execFileSync('/usr/bin/ditto', ['-x', '-k', join(output, archive!), place]);
  checkApp(join(place, `${NAME}.app`));
} finally { rmSync(place, { recursive: true, force: true }); }

if (dmg) {
  const image = join(output, IMAGE);
  if (notarize) {
    console.log('Apple проверяет DMG, обычно это несколько минут');
    const r = run('/usr/bin/xcrun', 'notarytool', 'submit', image, '--keychain-profile', profile, '--wait', '--timeout', '30m');
    must(r.ok && /status: Accepted/.test(r.text), `Apple не приняла DMG: ${r.text}`);
    // Билет появляется на серверах Apple не сразу.
    for (let i = 1; !run('/usr/bin/xcrun', 'stapler', 'staple', image).ok; i += 1) { must(i < 5, 'Билет Apple не вшивается в DMG'); await new Promise((ok) => { setTimeout(ok, 15_000); }); }
    accepted(image, '--type', 'open', '--context', 'context:primary-signature');
  }
  const mount = mkdtempSync(join(tmpdir(), 'prpg-release-dmg-'));
  execFileSync('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-quiet', '-mountpoint', mount, image]);
  try { checkApp(join(mount, `${NAME}.app`)); } finally { execFileSync('/usr/bin/hdiutil', ['detach', '-quiet', '-force', mount]); rmSync(mount, { recursive: true, force: true }); }
}

mkdirSync(ready, { recursive: true });
// Саму программу оставляем только пробную: рабочая обновляла бы себя прямо в папке сборки.
for (const f of ['latest-mac.yml', archive!, ...(dmg ? [IMAGE] : []), ...(trial ? ['mac-arm64'] : [])]) { rmSync(join(ready, f), { recursive: true, force: true }); renameSync(join(output, f), join(ready, f)); }
rmSync(output, { recursive: true, force: true });
console.log(`Готово: ${ready}`);
