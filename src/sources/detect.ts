import type { HeroType } from '../core/types.ts';

export interface Detected { type: HeroType; by: string | null; about: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keys = (v: unknown): string[] => (isObj(v) ? Object.keys(v) : []);

/** Тип продукта по файлам. `files` — пути, `read` — текст файла. */
export async function detectType(files: readonly string[], read: (f: string) => Promise<string | null>): Promise<Detected> {
  const shallow = files.filter((f) => f.split('/').length <= 3 && !f.includes('node_modules/'));
  const named = (n: string): string[] => shallow.filter((f) => f === n || f.endsWith(`/${n}`)).sort((a, b) => a.split('/').length - b.split('/').length);
  const json = async (f: string): Promise<Record<string, unknown>> => {
    try { const v = JSON.parse((await read(f)) ?? '') as unknown; return isObj(v) ? v : {}; } catch { return {}; }
  };
  const manifests = named('manifest.json').slice(0, 4);
  for (const f of manifests) if ('manifest_version' in (await json(f))) return { type: 'ext', by: f, about: String((await json(f)).description ?? '') };

  const packs = await Promise.all(named('package.json').slice(0, 8).map(async (f) => ({ f, j: await json(f) })));
  const about = String(packs[0]?.j.description ?? '');
  const deps = packs.map((p) => ({ ...p, d: [...keys(p.j.dependencies), ...keys(p.j.devDependencies)] }));
  const has = (...names: string[]): string | undefined => deps.find((p) => names.some((n) => p.d.includes(n)))?.f;
  const app = has('electron', '@tauri-apps/api', 'react-native', 'expo');
  if (app) return { type: 'app', by: app, about };
  const code = packs.find((p) => isObj(p.j.engines) && 'vscode' in p.j.engines);
  if (code) return { type: 'ext', by: code.f, about: String(code.j.description ?? '') };
  const xcode = shallow.find((f) => /\.xcodeproj\//.test(f)) ?? files.find((f) => /(^|\/)(Info\.plist|AndroidManifest\.xml|.*\.entitlements)$/.test(f));
  if (xcode) return { type: 'app', by: xcode.split('/').find((p) => /xcodeproj|plist|Manifest|entitlements/.test(p)) ?? xcode, about };
  const bot = has('telegraf', 'grammy', 'node-telegram-bot-api', 'discord.js', '@slack/bolt');
  if (bot) return { type: 'bot', by: bot, about };
  for (const f of [...named('requirements.txt'), ...named('pyproject.toml')].slice(0, 4)) {
    const t = (await read(f)) ?? '';
    if (/aiogram|telebot|python-telegram-bot|discord\.py|telethon/i.test(t)) return { type: 'bot', by: f, about };
    if (/django|flask|fastapi|streamlit/i.test(t)) return { type: 'web', by: f, about };
  }
  const web = has('next', 'nuxt', 'astro', 'vite', 'react-dom', 'vue', 'svelte', 'express', 'fastify', 'hono');
  if (web) return { type: 'web', by: web, about };
  const slides = files.find((f) => /\.(pptx|key|odp)$/i.test(f));
  const sources = files.filter((f) => /\.(ts|tsx|js|jsx|py|go|rs|swift|java|kt|rb|php|c|cpp|cs)$/i.test(f)).length;
  if (slides && sources < 10) return { type: 'deck', by: slides.split('/').at(-1)!, about };
  if (named('index.html')[0]) return { type: 'web', by: named('index.html')[0]!, about };
  const lib = named('package.json')[0] ?? named('Cargo.toml')[0] ?? named('go.mod')[0] ?? named('Package.swift')[0] ?? named('pyproject.toml')[0];
  if (lib) return { type: 'lib', by: lib, about };
  if (sources < 3 && files.some((f) => /\.(md|docx?|pdf|txt)$/i.test(f))) return { type: 'doc', by: null, about };
  return { type: 'app', by: null, about };
}
