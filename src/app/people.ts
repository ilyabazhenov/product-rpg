import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import type { Candidate, Draft, Hero, RepoSource, Source } from '../contract/state.ts';
import { BEASTS, HERO_TYPES, HUES, STAGES } from '../core/types.ts';
import { isDirectory, readText, walk } from '../platform/files.ts';
import { claudeProjects, isTemporary } from '../sources/claudeProjects.ts';
import { detectType } from '../sources/detect.ts';
import type { RepoInfo } from '../sources/github.ts';
import { githubName, headOf, isGit, remoteOf, topLevel } from '../sources/repo.ts';
import { loadCopies } from './download.ts';
import type { Ctx } from './context.ts';

const id = (): string => randomUUID().slice(0, 18);

/** Герой, в котором уже есть этот источник: папка, репозиторий или папка этого репозитория. */
export function ownerOf(c: Ctx, s: Source, except?: string): Hero | null {
  const repo = (s.kind === 'repo' ? s.repo : s.remote)?.toLowerCase();
  for (const h of c.heroes.values()) {
    if (h.id === except) continue;
    if (h.sources.some((x) => (x.kind === 'folder' && s.kind === 'folder' && x.path === s.path) || (repo !== undefined && (x.kind === 'repo' ? x.repo : x.remote)?.toLowerCase() === repo))) return h;
  }
  return null;
}

async function ofFolder(c: Ctx, raw: string, at: string | null): Promise<Candidate> {
  if (!(await isDirectory(raw))) throw new Error('Такой папки нет');
  if (isTemporary(raw)) throw new Error('Это временная или общая папка, а не проект');
  const git = await isGit(c.git, raw);
  const path = git ? (await topLevel(c.git, raw)) ?? raw : raw;
  const listed = git ? (await c.git.text(path, ['ls-files', '-z']))?.split('\0').filter(Boolean) ?? [] : await walk(path, (n, d) => d && /^(node_modules|\.git|\.build|build|dist|DerivedData|Pods|venv|\.venv)$/.test(n), 5000);
  const t = await detectType(listed, (f) => readText(join(path, f)));
  const pack = listed.includes('package.json') ? await readText(join(path, 'package.json')) : null;
  let name = basename(path);
  try { const j = JSON.parse(pack ?? '{}') as { productName?: unknown; build?: { productName?: unknown } }; const p = j.productName ?? j.build?.productName; if (typeof p === 'string' && p) name = p; } catch { /* имя папки */ }
  const remote = git ? await remoteOf(c.git, path) : null;
  const head = git ? await headOf(c.git, { dir: path, git: true, ref: 'HEAD' }) : null;
  const source: Source = { id: id(), kind: 'folder', path, remote };
  return { source, name, detail: t.about, at: at ?? head?.at ?? null, type: t.type, typeBy: t.by, heroId: ownerOf(c, source)?.id ?? null };
}

/** Папки, где пользователь работал в Claude Code. Одна папка — одна строка, даже если чаты шли из вложенных. */
export async function fromClaude(c: Ctx): Promise<Candidate[]> {
  const list = (await claudeProjects()).slice(0, 80);
  const out = new Map<string, Candidate>();
  for (let i = 0; i < list.length; i += 8) {
    const part = await Promise.all(list.slice(i, i + 8).map((p) => ofFolder(c, p.path, p.at).catch(() => null)));
    for (const x of part) {
      if (x?.source.kind !== 'folder') continue;
      const was = out.get(x.source.path);
      if (!was || (x.at ?? '') > (was.at ?? '')) out.set(x.source.path, x);
    }
  }
  return [...out.values()].sort((a, b) => Number(a.heroId !== null) - Number(b.heroId !== null) || (b.at ?? '').localeCompare(a.at ?? ''));
}

export const fromFolder = (c: Ctx, path: string): Promise<Candidate> => ofFolder(c, path, null);

const repoSource = (r: RepoInfo): RepoSource => ({ id: id(), kind: 'repo', repo: r.name, branch: null, closed: r.closed, sizeKb: r.sizeKb, fetchedAt: null });
const ofRepo = (c: Ctx, r: RepoInfo): Candidate => {
  const source = repoSource(r);
  return { source, name: r.name.split('/')[1]!, detail: [r.about, r.language].filter(Boolean).join(' · '), at: r.pushedAt, type: 'app', typeBy: null, heroId: ownerOf(c, source)?.id ?? null };
};

export async function fromGithub(c: Ctx): Promise<Candidate[]> {
  return (await c.github.repos()).map((r) => ofRepo(c, r)).sort((a, b) => Number(a.heroId !== null) - Number(b.heroId !== null) || (b.at ?? '').localeCompare(a.at ?? ''));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export async function fromLink(c: Ctx, link: string): Promise<Candidate> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(link.trim()) && !githubName(link)) throw new Error('Это не ссылка на репозиторий GitHub. Пример: github.com/owner/name');
  const info = await c.github.repo(link);
  const base = ofRepo(c, info);
  if (!info.branch) return { ...base, detail: 'Репозиторий пуст: изучать пока нечего' };
  try {
    const tree = await c.github.read(`repos/${info.name}/git/trees/${info.branch}?recursive=1`);
    const files = isObj(tree) && Array.isArray(tree.tree) ? tree.tree.filter(isObj).filter((t) => t.type === 'blob').map((t) => String(t.path)) : [];
    const t = await detectType(files, async (f) => {
      const v = await c.github.read(`repos/${info.name}/contents/${f}`).catch(() => null);
      return isObj(v) && typeof v.content === 'string' ? Buffer.from(v.content, 'base64').toString('utf8') : null;
    });
    return { ...base, type: t.type, typeBy: t.by };
  } catch { return base; }
}

function cleanSource(s: Source): Source {
  if (s.kind === 'folder' && typeof s.path === 'string' && s.path.startsWith('/')) return { id: id(), kind: 'folder', path: s.path, remote: typeof s.remote === 'string' ? githubName(`github.com/${s.remote}`) : null };
  if (s.kind === 'repo' && /^[\w.-]+\/[\w.-]+$/.test(s.repo)) return { id: id(), kind: 'repo', repo: s.repo, branch: typeof s.branch === 'string' && /^\w[\w./-]{0,199}$/.test(s.branch) ? s.branch : null, closed: s.closed === true, sizeKb: Number(s.sizeKb) || 0, fetchedAt: null };
  throw new Error('Неверный источник');
}

function claim(c: Ctx, s: Source, except?: string): void {
  const h = ownerOf(c, s, except);
  if (h) throw new Error(`${s.kind === 'repo' ? `Репозиторий ${s.repo}` : `Папка ${basename(s.path)}`} уже входит в героя «${h.name}». Один продукт — один герой`);
}

const cut = (s: unknown, max: number): string => (typeof s === 'string' ? s.trim().slice(0, max) : '');

export async function add(c: Ctx, d: Draft): Promise<string> {
  const name = cut(d.name, 60);
  if (!name) throw new Error('Дайте герою имя');
  if (!HERO_TYPES.includes(d.type) || !STAGES.includes(d.stage) || !BEASTS.includes(d.beast) || !HUES.includes(d.hue)) throw new Error('Неверный облик героя');
  if (!Array.isArray(d.sources) || d.sources.length === 0) throw new Error('Выберите папку или репозиторий');
  const sources = d.sources.map((s) => cleanSource(s));
  for (const s of sources) claim(c, s);
  const h: Hero = {
    version: 1, id: id(), name, about: cut(d.about, 120), type: d.type, stage: d.stage, beast: d.beast, hue: d.hue, sources, createdAt: new Date().toISOString(), answers: {}, summaries: {}, unreleased: false,
    assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null,
  };
  c.heroes.set(h.id, h);
  await c.save(h);
  loadCopies(c, h);
  return h.id;
}

export async function addSource(c: Ctx, h: Hero, raw: Source): Promise<void> {
  const s = cleanSource(raw);
  claim(c, s, h.id);
  const repo = s.kind === 'repo' ? s.repo : s.remote;
  const twin = h.sources.find((x) => (x.kind === 'folder' && s.kind === 'folder' && x.path === s.path) || (repo !== null && (x.kind === 'repo' ? x.repo : x.remote) === repo));
  // Папка того же репозитория заменяет его копию: код берём с диска.
  if (twin && !(twin.kind === 'repo' && s.kind === 'folder')) throw new Error('Этот источник у героя уже есть');
  h.sources = twin ? h.sources.map((x) => (x === twin ? s : x)) : [...h.sources, s];
  // Читать разрешали прежний набор: о новом источнике спросим заново.
  if (!twin) h.readers = [];
  await c.save(h);
  loadCopies(c, h);
}
