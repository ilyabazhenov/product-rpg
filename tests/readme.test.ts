import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import data from '../checks/app.json' with { type: 'json' };
import { FINDS, NARROW, print } from '../scripts/readme-look.ts';
import { LANGS } from '../site/config.ts';
import { COPY } from '../site/pages/parts.ts';

const README = { en: 'README.md', ru: 'docs/README.ru.md' } as const;
const DOCS = [...Object.values(README), 'docs/CONTRIBUTING.md'];
const read = (f: string): string => readFileSync(f, 'utf8');
const links = (text: string): string[] => [...text.matchAll(/(?:src|srcset|href)="([^" ]+)(?: \dx)?"|\]\(([^)\s]+)\)/g)].map((m) => (m[1] ?? m[2])!);
/** Якорь заголовка, как его делает GitHub. */
const anchors = (text: string): string[] => [...text.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replaceAll(' ', '-'));
const drawn = (lang: string): string[] => readdirSync(`docs/images/${lang}`).filter((f) => /\.(png|svg)$/.test(f)).sort();
const images = LANGS.flatMap((l) => drawn(l).map((f) => `docs/images/${l}/${f}`));
const note = (): { print: string; files: Record<string, string> } => JSON.parse(read('docs/images/art.json')) as ReturnType<typeof note>;

describe('страница репозитория', () => {
  it('ссылки и картинки ведут на то, что есть', () => {
    for (const f of DOCS) {
      const text = read(f);
      const missing = links(text).filter((l) => !/^https?:/.test(l)).filter((l) => (l.startsWith('#') ? !anchors(text).includes(l.slice(1)) : !existsSync(normalize(join(dirname(f), l)))));
      expect(missing, f).toEqual([]);
    }
  });
  it('у двух языков одни и те же картинки, и каждая показана', () => {
    expect(drawn('en')).toEqual(drawn('ru'));
    for (const l of LANGS) expect([...new Set(links(read(README[l])).filter((x) => x.includes(`images/${l}/`)).map((x) => x.split('/').at(-1)!))].sort(), l).toEqual(drawn(l));
    for (const l of LANGS) for (const m of read(README[l]).matchAll(/max-width: (\d+)px/g)) expect(Number(m[1])).toBe(NARROW);
  });
  it('картинки нарисованы по нынешним текстам', () => {
    expect(note().print, 'npm run readme:art').toBe(print());
    const now = Object.fromEntries([...images, 'docs/images/social.png'].map((f) => [f, createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16)]));
    expect(note().files, 'npm run readme:art').toEqual(now);
  });
  it('описания картинок говорят то же, что картинки', () => {
    for (const l of LANGS) {
      const alt = (name: string): string => new RegExp(`/${name}\\.(?:png|svg)" alt="([^"]+)"`).exec(read(README[l]))![1]!.toLowerCase();
      const t = COPY[l];
      for (const g of t.gear.items) for (const w of [g.gear, g.name]) expect(alt('gear'), l).toContain(w.toLowerCase());
      expect(alt('strikes').match(/\d+/g), l).toEqual([t.trial.strikes.filter((s) => s.by !== null).length, t.trial.strikes.length].map(String));
      expect(alt('task'), l).toContain(t.quest.name.toLowerCase());
      expect(alt('task').match(/\d+/g), l).toEqual(t.quest.gain.match(/\d+/g));
      for (const w of [t.hero.left, t.hero.right]) expect(alt('lens'), l).toContain(w.toLowerCase());
    }
  });
  it('число проверок и трещины — как в приложении', () => {
    for (const f of Object.values(README)) expect(new Set([...read(f).matchAll(/(\d+) (?:checks|провер)/g)].map((m) => Number(m[1]))), f).toEqual(new Set([data.checks.length]));
    for (const f of FINDS) expect(data.checks.find((c) => c.id === f.check), f.check).toMatchObject({ stat: f.stat, wound: true });
  });
  it('в картинках и текстах нет чужих адресов, скриптов и путей с этого компьютера', () => {
    for (const f of images.filter((i) => i.endsWith('.svg'))) {
      const svg = read(f).replaceAll('xmlns="http://www.w3.org/2000/svg"', '');
      expect(svg, f).not.toMatch(/https?:|<script|<foreignObject|\son\w+=|\/Users\//i);
    }
    for (const f of DOCS) expect(read(f), f).not.toMatch(/\/Users\/|\/home\//);
  });
  it('картинки лёгкие', () => {
    const all = [...images, 'docs/images/hero.png', 'docs/images/social.png'].map((f) => ({ f, size: statSync(f).size }));
    expect(all.filter((x) => x.size > 200_000)).toEqual([]);
    expect(all.reduce((n, x) => n + x.size, 0)).toBeLessThan(3_000_000);
  });
});
