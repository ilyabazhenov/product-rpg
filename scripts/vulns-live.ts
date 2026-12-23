/**
 * Живая сверка с osv.dev и endoflife.date, без моделей: в каждой экосистеме известный уязвимый пакет находится, а чистый — нет.
 * Наружу уходят только имена открытых пакетов из этого файла. Запуск: npx vite-node scripts/vulns-live.ts
 */
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { compute, type Fact, type Net } from '../src/facts/index.ts';
import { removeDir } from '../src/platform/files.ts';
import { createGit } from '../src/platform/git.ts';
import { getJson } from '../src/platform/net.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { createGithub } from '../src/sources/github.ts';

const programs = createPrograms();
const git = createGit(programs);
const gh = createGithub(programs, git);
const net: Net = { json: (u, b) => getJson(u, b === undefined ? {} : { body: b }), github: (p) => gh.read(p) };
const cargo = (n: string, v: string): Record<string, string> => ({ 'Cargo.toml': `[dependencies]\n${n} = "${v}"\n`, 'Cargo.lock': `version = 4\n[[package]]\nname = "${n}"\nversion = "${v}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n` });
const composer = (name: string, version: string): Record<string, string> => ({ 'composer.lock': JSON.stringify({ packages: [{ name, version, 'notification-url': 'https://packagist.org/downloads/' }] }) });
const nuget = (n: string, v: string): Record<string, string> => ({ 'packages.lock.json': JSON.stringify({ dependencies: { 'net8.0': { [n]: { type: 'Direct', resolved: v } } } }) });
const pub = (n: string, v: string): Record<string, string> => ({ 'pubspec.lock': `packages:\n  ${n}:\n    dependency: "direct main"\n    description:\n      url: "https://pub.dev"\n    source: hosted\n    version: "${v}"\n` });
const mix = (n: string, v: string): Record<string, string> => ({ 'mix.exs': `{:${n}, "~> ${v}"}`, 'mix.lock': `%{\n  "${n}": {:hex, :${n}, "${v}", "a", [:mix], [], "hexpm", "b"},\n}\n` });
const swift = (repo: string, version: string): Record<string, string> => ({ 'Package.swift': 'let a = 1\n', 'Package.resolved': JSON.stringify({ pins: [{ location: `https://github.com/${repo}.git`, state: { version } }] }) });
const CENTRAL = { 'settings.gradle': 'repositories { mavenCentral() }\n' };
const gem = (n: string, v: string): Record<string, string> => ({ 'app.rb': 'x\n', Gemfile: `gem '${n}'\n`, 'Gemfile.lock': `GEM\n  remote: https://rubygems.org/\n  specs:\n    ${n} (${v})\n` });
const golang = (v: string): Record<string, string> => ({ 'go.mod': 'module example.test/app\n\ngo 1.21\n\nrequire golang.org/x/crypto v0.10.0\n', 'main.go': 'package main\n\nimport "golang.org/x/crypto/ssh"\n\nfunc main() { _ = ssh.NewClient }\n', Dockerfile: `FROM golang:${v}\n` });

/** Проверка, что ждём, проект. */
const CASES: [string, string, Fact['verdict'], Record<string, string>][] = [
  ['npm, старый', 'Б2', 'no', { 'package.json': '{"dependencies":{"lodash":"4.17.15"}}', 'package-lock.json': JSON.stringify({ packages: { 'node_modules/lodash': { version: '4.17.15' } } }) }],
  ['npm, чистый', 'Б2', 'yes', { 'package.json': '{"dependencies":{"ms":"2.1.3"}}', 'package-lock.json': JSON.stringify({ packages: { 'node_modules/ms': { version: '2.1.3' } } }) }],
  ['npm, вредоносный среди средств разработки', 'Б2', 'no', { 'package.json': '{"devDependencies":{"flatmap-stream":"0.1.1"}}', 'package-lock.json': JSON.stringify({ packages: { 'node_modules/flatmap-stream': { version: '0.1.1', dev: true, resolved: 'https://registry.npmjs.org/flatmap-stream/-/flatmap-stream-0.1.1.tgz' } } }) }],
  ['npm, вредоносный без номера MAL', 'Б2', 'no', { 'package.json': '{"devDependencies":{"eslint-scope":"3.7.2"}}', 'package-lock.json': JSON.stringify({ packages: { 'node_modules/eslint-scope': { version: '3.7.2', dev: true, resolved: 'https://registry.npmjs.org/eslint-scope/-/eslint-scope-3.7.2.tgz' } } }) }],
  ['Python, старый', 'Б2', 'no', { 'requirements.txt': '# via x\nDjango==3.2.0\n' }],
  ['Python, чистый', 'Б2', 'yes', { 'requirements.txt': '# via x\nsix==1.16.0\n' }],
  ['Go, старый', 'Б2', 'no', golang('1.20.0')],
  ['Rust, старый', 'Б2', 'no', cargo('openssl', '0.10.40')],
  ['Rust, заброшенный', 'Б2', 'yes', cargo('paste', '1.0.15')],
  ['Ruby, старый', 'Б2', 'no', gem('actionpack', '6.0.0')],
  ['Ruby, чистый', 'Б2', 'yes', gem('rake', '13.2.1')],
  ['PHP, старый', 'Б2', 'no', composer('symfony/http-kernel', 'v5.0.0')],
  ['PHP, чистый', 'Б2', 'yes', composer('psr/log', '3.0.0')],
  ['Maven, старый', 'Б2', 'no', { ...CENTRAL, 'gradle.lockfile': 'org.apache.logging.log4j:log4j-core:2.14.0=runtimeClasspath\n' }],
  ['Maven, чистый', 'Б2', 'yes', { ...CENTRAL, 'gradle.lockfile': 'org.slf4j:slf4j-api:2.0.13=runtimeClasspath\n' }],
  ['.NET, старый', 'Б2', 'no', nuget('Newtonsoft.Json', '12.0.1')],
  ['.NET, чистый', 'Б2', 'yes', nuget('Newtonsoft.Json', '13.0.3')],
  ['Dart, чистый', 'Б2', 'yes', pub('path', '1.9.0')],
  ['Elixir, чистый', 'Б2', 'yes', mix('jason', '1.4.4')],
  ['Swift, старый', 'Б2', 'no', swift('apple/swift-nio-http2', '1.19.0')],
  ['Swift, другой регистр', 'Б2', 'no', swift('Apple/swift-nio-http2', '1.19.0')],
  ['Django 3.2', 'Т1', 'no', { 'requirements.txt': '# via x\nDjango==3.2.0\n' }],
  ['Node.js 16', 'Т1', 'no', { 'a.js': 'x', Dockerfile: 'FROM node:16\n' }],
  ['.NET 6', 'Т1', 'no', { 'a.csproj': '<Project><PropertyGroup><TargetFramework>net6.0</TargetFramework></PropertyGroup></Project>' }],
  ['Laravel 8', 'Т1', 'no', composer('laravel/framework', 'v8.0.0')],
  ['Rails 6.0', 'Т1', 'no', gem('rails', '6.0.0')],
  ['Go 1.20', 'Т1', 'no', { 'go.mod': 'module a.b/c\n', Dockerfile: 'FROM golang:1.20.0\n' }],
  ['React Native 0.70', 'Т1', 'no', { 'package.json': '{"dependencies":{"react-native":"0.70.0"}}', 'package-lock.json': JSON.stringify({ packages: { 'node_modules/react-native': { version: '0.70.0' } } }) }],
];
const root = await mkdtemp(join(tmpdir(), 'prpg-vulns-'));
let bad = 0;
try {
  const left = CASES.map((c, i) => [i, ...c] as const);
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let c = left.shift(); c; c = left.shift()) {
      const [i, name, id, want, files] = c;
      const dir = join(root, String(i));
      for (const [f, t] of Object.entries(files)) { await mkdir(dirname(join(dir, f)), { recursive: true }); await writeFile(join(dir, f), t); }
      const f = (await compute([id], { git, repo: null, dir, files: Object.keys(files), left: [], net, now: Date.now() })).get(id);
      if (f?.verdict !== want) bad += 1;
      console.log(`${f?.verdict === want ? '=' : '≠'} ${name}: ${f?.verdict ?? 'исполнитель'}${f?.verdict === want ? '' : `, ждали ${want}`} — ${f?.why ?? ''}${f?.evidence[0]?.output ? `\n    ${f.evidence[0].output.slice(0, 200)}` : ''}`);
    }
  }));
} finally { await removeDir(root); }
console.log(bad === 0 ? '\nВсё сошлось' : `\nНе сошлось: ${bad}`);
process.exitCode = bad === 0 ? 0 : 1;
