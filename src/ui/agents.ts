import type { AppState } from '../contract/state.ts';
import { day, plural, type PartNote } from './format.ts';
import { T } from './texts.ts';

/** Программа, которую запускает агент. null — приложение открыто оттуда, где не останется. */
export type AgentCommand = { command: string; args: string[] } | null;
export type Client = keyof typeof T.agents.clients;
export const CLIENTS = Object.keys(T.agents.clients) as Client[];

/** Слово для терминала: с пробелом или кавычкой берём в кавычки целиком. */
const word = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

/** Чем подключить агента: команда или кусок файла настроек. */
export function configFor(client: Client, { command, args }: NonNullable<AgentCommand>): string {
  const line = [command, ...args].map(word).join(' ');
  switch (client) {
    case 'claude': return `claude mcp add --scope user productrpg -- ${line}`;
    case 'codex': return `codex mcp add productrpg -- ${line}`;
    case 'vscode': return JSON.stringify({ servers: { productrpg: { type: 'stdio', command, args } } }, null, 2);
    case 'any': return JSON.stringify({ mcpServers: { productrpg: { command, args } } }, null, 2);
  }
}

const MIN = 60_000;
/** «только что», «2 минуты назад», «3 часа назад», а дальше — день. */
export function lastText(last: AppState['agents']['last'], now = Date.now()): string {
  if (!last) return T.agents.nobody;
  const min = Math.max(0, Math.floor((now - Date.parse(last.at)) / MIN));
  const when = min < 1 ? T.agents.justNow : min < 60 ? T.agents.ago(plural(min, 'минуту', 'минуты', 'минут')) : min < 24 * 60 ? T.agents.ago(plural(Math.floor(min / 60), 'час', 'часа', 'часов')) : day(last.at, now);
  const { did } = last;
  return `${last.who}, ${when}${did ? `: ${{ take: T.agents.took, submit: T.agents.sent, object: T.agents.objected }[did.what](did.title, did.hero)}` : ''}`;
}

/** Строка под названием раздела. `command` не задан — ещё не узнали. */
export function agentsNote({ settings, agents }: Pick<AppState, 'settings' | 'agents'>, command: AgentCommand | undefined): PartNote {
  const N = T.settings.note.agents;
  if (!settings.agents) return { text: N.off };
  if (agents.problem) return { text: N.failed, tone: 'bad' };
  return command === null ? { text: N.place, tone: 'bad' } : { text: N.on };
}
