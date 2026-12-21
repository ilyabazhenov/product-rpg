import { baseOf } from './types.ts';

export const isDockerfile = (f: string): boolean => /^(.*\.)?(Dockerfile|Containerfile)(\..*)?$/i.test(baseOf(f));
/** Образ для разработки и проверок: пользователю он не едет. */
const DEV = /(^|[._/-])(dev|devcontainers?|develop|development|tests?|ci|debug|local)([._/-]|$)/i;

/** Образ и его метка. Метка `null` — не указана или задана тем, чего в файле нет. */
export interface Image { name: string; tag: string | null }

/** Образы из `FROM` по порядку: последний — тот, в котором программа работает. */
export function images(file: string, text: string | null): Image[] {
  if (text === null || DEV.test(file)) return [];
  const args = new Map<string, string>();
  const out: Image[] = [];
  for (const raw of text.split('\n')) {
    if (raw.length > 1000) continue;
    const w = raw.trim().split(/\s+/);
    const verb = w[0]?.toUpperCase();
    if (verb === 'ARG') for (const a of w.slice(1)) { const at = a.indexOf('='); if (at > 0) args.set(a.slice(0, at), a.slice(at + 1).replace(/^["']|["']$/g, '')); }
    if (verb !== 'FROM') continue;
    const ref = (w.slice(1).find((s) => !s.startsWith('--')) ?? '').replace(/\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)/g, (_, a: string | undefined, or: string | undefined, b: string | undefined) => args.get(a ?? b ?? '') ?? or ?? '$');
    const [name = '', tag = ''] = ref.split('@')[0]!.split('/').at(-1)!.split(':');
    out.push({ name: name.toLowerCase(), tag: tag === '' || tag.includes('$') ? null : tag });
  }
  return out;
}
