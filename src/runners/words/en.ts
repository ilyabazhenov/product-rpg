import type { Same } from '../../lang/index.ts';
import type { ru } from './ru.ts';

const heard = (said: string): string => (said ? `. The service answered: ${said}` : '');
/** Замечания по полям написаны для модели, по-русски: человеку хватит имён полей. У ответа целиком имени нет, вместо него там русское слово. */
const fields = (bad: readonly string[]): string => [...new Set(bad.map((b) => b.split(': ')[0]!).map((f) => (/^[\w.[\]-]+$/.test(f) ? f : 'the whole answer')))].join(', ');

/** Перед командой `claude` стоит run, with или command: по этим словам окно узнаёт команду. */
export const en: Same<typeof ru> = {
  step: 'searching the code',
  late: 'The judge did not answer in time. Try again or choose a faster model',
  unfit: 'The judge did not answer in the expected form. Try again or choose another model',
  failure: {
    limit: (program) => `The ${program} limit is used up`,
    login: (program) => `You are not signed in to ${program}. Run ${program} in the terminal, sign in and try again`,
    old: (program) => `This version of ${program} does not support a restriction ProductRPG needs. Update it`,
    failed: (program, said) => `${program} stopped working on the request. Try again, and if that doesn’t help, run ${program} in the terminal: there you can see what is wrong${said ? `. It answered: ${said}` : ''}`,
  },
  claude: {
    install: 'Install Claude Code and sign in with claude in the terminal', dead: 'The claude program was found but does not start', login: 'Open the terminal, run claude and sign in with /login', missing: 'Claude Code was not found',
    old: (version, lock) => `Claude Code ${version} does not support a restriction ProductRPG needs (${lock}). Update it: claude update`, help: 'help',
  },
  codex: {
    install: 'Install Codex and sign in with codex login', dead: 'The codex program was found but does not start', login: 'Open the terminal and run codex login', missing: 'Codex was not found',
    old: (version, lock) => `Codex ${version} does not support a restriction ProductRPG needs (${lock}). Update it`, unfinished: 'the turn did not finish',
  },
  api: {
    badUrl: (name) => `The address of ${name} is damaged. Remove the connection and add it again`, noKey: (name) => `Could not read the key for ${name}. Enter it again in Settings`,
    locked: 'Your Mac is waiting for permission to use the key. Enter your Mac password and click “Always Allow”', silent: (name) => `${name} is not responding`,
    tooBig: (model) => `The project does not fit into the memory of the model ${model}. Choose a model with a larger context window`, noAnswer: 'The model read the project but never gave an answer. Try again or choose another model',
    unfit: (why) => `The judge did not answer in the expected form. Try again or choose another model. What is wrong: ${why}`,
    cutText: (tool) => `the answer broke off halfway and did not reach the ${tool} tool`, noCall: (tool, bad) => `the answer must come in one call of the ${tool} tool${bad.length > 0 ? `. Fields that do not fit: ${fields(bad)}` : ''}`,
    cut: 'the answer broke off halfway', broken: 'the JSON in the answer is damaged', fields: (bad) => `fields that do not fit: ${fields(bad)}`,
  },
  service: {
    noMoney: (name) => `Your ${name} account is out of money`, badKey: (name) => `${name} did not accept the key`, limit: (name) => `The ${name} limit is used up`,
    moved: (name) => `${name} redirects to another address. Enter the exact address of the service`,
    failed: (name, status, said) => `${name} could not handle the request (${status}). Wait a few minutes and try again, or choose another model${heard(said)}`,
    effort: (model) => `The model ${model} does not accept this effort. Choose “Model default”`, notChat: (model) => `The model ${model} is not a chat model. Choose another one`,
    noTools: (model, said) => `The model ${model} cannot read files with tools. Choose another one${said ? `: ${said}` : ''}`,
    noModel: (name, model) => `${name} has no model ${model}`, denied: (name, model, said) => `${name} denied access. Check that your key can use the model ${model}${heard(said)}`,
    notOpenAi: (url) => `There is no OpenAI-compatible service at ${url}`,
    refused: (name, status, said) => `${name} rejected the request (${status}). Check the model and the address in Settings → Judges, or choose another judge${heard(said)}`,
    lost: (name) => `No connection to ${name}. Check your internet connection and try again`, noModels: (name) => `No connection to ${name}. Check your internet connection and the address of the service`,
    cert: {
      unknown: (name) => `Your Mac does not trust the certificate of ${name}. If this is your server, add the certificate to Keychain Access, choose “Always Trust” and restart ProductRPG`,
      issuer: (name) => `Your Mac does not know who issued the certificate of ${name}. If this is your server, add the certificate of the authority that issued it to Keychain Access, choose “Always Trust” and restart ProductRPG. Or set up the full certificate chain on the server`,
      expired: (name) => `The certificate of ${name} has expired. Renew it on the server and check the date on your Mac`,
      early: (name) => `The certificate of ${name} is not valid yet. Check the date on your Mac`,
      name: (name) => `The certificate was issued for a different address than ${name}. Check the address of the service`,
    },
    busy: (name) => `${name} is overloaded and broke off the answer. Wait a few minutes and try again`, filtered: (name) => `${name} stopped the answer: its content filter was triggered. Choose another model`,
    down: (name, status) => `${name} is not responding right now (${status}). Wait a few minutes and try again`,
  },
};
