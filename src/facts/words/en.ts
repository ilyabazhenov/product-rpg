import type { Same } from '../../lang/index.ts';
import { plural } from '../types.ts';
import type { ru } from './ru.ts';

const files = (n: number): string => plural(n, 'file', 'files');
const day = (s: string): string => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(s));

export const en: Same<typeof ru> = {
  more: (n) => ` and ${n} more`,
  noHistory: 'The project has no git history',
  failed: (why) => `Could not compute this: ${why}`, error: 'an error',
  agents: {
    none: 'There is no rules file for the agent',
    size: (n) => `Every chat loads ${plural(n, 'line', 'lines')} of rules, the limit is 200`, sizeHow: 'non-empty lines in the rules',
    empty: 'The rules have no paths or commands', real: (n) => `All paths and commands in the rules are real: ${n} checked`, realHow: 'check of paths and commands', realOf: (n) => `${n} of ${n}`,
    stale: (n, list) => `The rules have ${plural(n, 'outdated path or command', 'outdated paths and commands')}: ${list}`,
    apart: (main, others) => `The rules are in ${main}, but ${others.join(', ')} ${others.length === 1 ? 'doesn’t' : 'don’t'} include it: add the line @${main} or a symbolic link`,
    wired: (main) => `The agent gets the rules on its own: ${main}`, wiredHow: 'rules files in the project root',
    noSettings: 'There are no agent settings in git, so they don’t allow anything extra',
    key: (file, kind) => `Found in ${file}: ${kind}`, keyHow: (file) => `search for keys in ${file}`, keyLine: (n, kind) => `line ${n}: ${kind}`,
    any: (file, what) => `${file} allows any command without asking: ${what}`, open: (file, line) => `${file} removes the restrictions: ${line}`,
    clean: (n) => `No keys and no permission to run any command: ${files(n)} checked`,
  },
  code: {
    unread: 'Could not read the history', few: 'There are fewer than five fixes in the history', fixes: (n) => `fixes: ${n}`,
    tested: (all, good) => `Tests changed in ${good} of the last ${all} fixes`, withTest: 'with a test', noTest: 'without a test',
  },
  deps: {
    none: 'There are no third-party dependencies', offline: 'No connection: nothing to compare the versions with',
    open: (list) => `Versions are not pinned in ${list}`, unsure: (list) => `Can’t tell whether all libraries are pinned: ${list}`, noLock: 'Can’t tell how the versions are pinned',
    pinned: (list) => `Versions are pinned: ${list}`, pinnedHow: 'lock files in git',
    part: (list) => `We only compare npm and Swift and don’t query other registries: ${list}`,
    unread: (list) => `Could not read the versions: ${list}`, nobody: 'No third-party library ships to users', direct: 'direct dependencies',
    fresh: (n) => `All direct libraries are at most one major version behind: ${n} checked`, how: 'check against the registry',
    old: (list) => `More than one major version behind: ${list}`, oldOne: (name, version, latest) => `${name} ${version} (latest is ${latest})`,
  },
  locks: {
    unread: 'could not be read', noLock: 'no lock file, so exact versions are unknown', format: 'we don’t read this format', noVersion: 'a library without a version or not from GitHub',
    closed: 'not from a public registry', closedTail: ', not checked', odd: 'unreadable lines', elsewhere: 'the version is set elsewhere', loose: 'versions are not pinned',
    count: (n) => plural(n, 'library', 'libraries'),
    pods: 'the vulnerability database has no CocoaPods libraries', conan: 'the vulnerability database has no Conan libraries', vcpkg: 'the vulnerability database has no vcpkg libraries',
    goLow: 'the Go version in go.mod is only a lower bound, the one used to build is unknown', goNone: 'the Go version is not stated', goOld: 'before Go 1.17 the file does not list nested libraries',
    registry: 'can’t tell which registry the libraries come from, not checked', noNested: 'the file does not list nested libraries', nested: 'can’t tell whether nested libraries are listed', extras: 'versions of optional groups are not pinned',
  },
  packages: { files: 'dependency files', c: 'C and C++', noVersion: 'unreadable versions', noManifest: 'no dependency file' },
  vulns: {
    closed: 'private repository, not checked', noGithub: (name) => `GitHub did not answer about ${name}`,
    silent: (n) => `no answer about ${plural(n, 'package', 'packages')}`, lost: (n) => `records that could not be read: ${n}`,
    remove: 'malicious, remove it', noFix: 'no fix available', fixed: (version, all) => `fixed in ${version}${all ? '' : ', but not everything'}`, how: 'version check against osv.dev',
    low: 'the exact version is unknown, package.json only sets a lower bound', unread: 'could not read the versions',
    checked: (n, by) => `${plural(n, 'package', 'packages')} checked${by ? ` (${by})` : ''}`,
    aside: (list) => ` Not looked at: ${list}.`,
    tools: (n, closed) => ` No malicious packages are known among the development tools: ${n} checked${closed > 0 ? `, ${closed} not checked because the address is missing or it is another registry` : ''}.`,
    toolsBlind: (list) => ` Development tools were not checked, there is no lock file: ${list}.`, toolsOnly: 'development tools only',
    gap: (from, why) => `${from} (${why})`, missing: (list) => `Not checked: ${list}.`,
    evil: (mark, names) => `${mark}: ${names}. Remove this version and change the keys and passwords that were on the computer where it was installed.`,
    also: (names) => ` There are also critical or high vulnerabilities in ${names}.`, bad: (names) => `Critical or high vulnerabilities in ${names}`,
    unclear: 'The lock file doesn’t show whether this ships to users',
    unrated: (names, v4) => `Severity is not stated${v4 ? ' (there is only a CVSS 4 score, which we don’t count)' : ''}: ${names}.`,
    partly: (missing) => `The vulnerability database did not answer in full. ${missing}`, read: (checked) => `No dangerous vulnerabilities are known in what was read: ${checked}. `,
    zero: (n, tools) => `packages: ${n}, critical and high: 0${tools > 0 ? `; development tools: ${tools}, malicious: 0` : ''}`,
    clean: (checked) => `No dangerous vulnerabilities are known in what ships to users: ${checked}`,
  },
  platforms: {
    seen: (version, from, alive) => `in the project: ${version} (${from}); supported: ${alive}`,
    newer: (name) => `${name} is newer than the list of supported versions`, noBranch: (name) => `${name}: this version is not in the list`,
    alive: (name, until) => `${name} is supported${until ? ` until ${day(until)}` : ''}`,
    dead: (name) => `${name} is no longer supported`, odd: (title, from) => `${title}: can’t make out the version in ${from}`,
  },
  portable: {
    clean: (n) => `The code and settings have no paths from someone’s own computer: ${files(n)} checked`, where: 'code and build settings: /Users/…, /home/…, C:\\Users\\…',
    bad: (n, where) => `Won’t work on another computer: ${plural(n, 'path', 'paths')} from the author’s computer, for example in ${where.join(' and ')}`,
  },
  secrets: {
    kinds: {
      openai: 'OpenAI or Anthropic key', github: 'GitHub token', aws: 'AWS key', google: 'Google key', slack: 'Slack token', supabase: 'Supabase key', stripe: 'Stripe key', telegram: 'Telegram token',
      key: 'private key', link: 'password in a connection string', service: 'Supabase service_role key', env: 'password in an .env file',
    },
    unread: 'Could not read the whole history', where: 'the whole git history, all branches',
    doubt: (list) => `The git history has a password or a key, but its look doesn’t tell whether it is real or a placeholder. Check it yourself: ${list}`,
    calm: (n) => `Strings that look like keys appear only in tests and examples: ${n}`, clean: 'The whole history has no keys of known kinds and no passwords in connection strings or .env files',
    bad: (n, list) => `The git history has ${plural(n, 'place that looks like a real secret', 'places that look like real secrets')}: ${list}`,
    at: (kind, file) => `${kind} in ${file}`,
  },
  shipped: {
    bad: (n, list) => `The finished build has ${plural(n, 'place that looks', 'places that look')} like the owner’s key: ${list}. Anyone who downloads the app can get it`, how: 'search for keys in the finished build',
    unread: (mark, name) => `But ${mark}: ${name}`, none: 'There is no finished build next to the project, so it was not checked', clean: (name) => `The finished build has none either: ${name}`,
  },
  models: { none: 'The product does not call a model', how: 'search for model libraries, addresses and launches', read: (n) => `read: ${files(n)}, found: 0` },
  look: {
    none: 'We found no screens in the project', where: 'styles, pages and screen code',
    missed: (n, list) => `Could not read ${files(n)}: ${list}`, failed: (missed) => `Could not measure the look. ${missed}`,
    sizes: (n) => `${plural(n, 'font size', 'font sizes')} in total`, often: (n, percent) => `${n} font sizes, the eight most common cover ${percent}% of places`,
    shared: 'all colors come from the shared set', aside: (percent, own) => `${percent}% of colors are outside the shared set, ${own} of them different`,
    list: (list) => `sizes: ${list}`, odd: (n, file) => `rare sizes: ${n}, ${file}`, raw: (n, file) => `colors written as numbers: ${n}, ${file}`,
    yes: 'The look rests on one shared set', almost: 'There is a shared set, but the styles often stray from it', no: 'There is no shared set, or it is bypassed', how: 'font sizes and colors in the styles', even: 'no deviations',
  },
};
