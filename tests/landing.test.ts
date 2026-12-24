import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import data from '../checks/app.json' with { type: 'json' };
import { buildSite } from '../site/build.ts';
import { cleanName, decode, encode, firstFix, lookOf, type Reply } from '../site/client/share.ts';
import { BASE, LANGS, PAGES, PATHS, RUN, SITE } from '../site/config.ts';
import { GRID } from '../site/pages/home.ts';
import { CHECKS_EN } from '../site/text/checks.en.ts';
import { en } from '../site/text/en.ts';
import { ru } from '../site/text/ru.ts';
import { STATS } from '../src/core/types.ts';

/** Строение текста без слов: ключи, длины списков и виды значений. */
const shape = (v: unknown): unknown => (Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]).sort()) : v === null ? null : typeof v);
const plain = (html: string): string => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const unescape = (s: string): string => s.replace(/<[^>]+>/g, '');

const out = mkdtempSync(join(tmpdir(), 'prpg-site-'));
let files: Map<string, string>;
const pages = LANGS.flatMap((lang) => PAGES.map((id) => ({ lang, id, name: `${PATHS[lang][id].slice(1)}index.html` })));
const copy = { ru, en };
beforeAll(async () => { files = await buildSite(out); });
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('тексты сайта', () => {
  it('русский и английский совпадают по составу', () => {
    expect(shape(en)).toEqual(shape(ru));
    for (const key of ['stat', 'face', 'v'] as const) {
      const pick = (v: unknown): string[] => [...JSON.stringify(v).matchAll(new RegExp(`"${key}":"(\\w+)"`, 'g'))].map((m) => m[1]!);
      expect(pick(en)).toEqual(pick(ru));
    }
  });
  it('переведены ровно те проверки, что есть в приложении', () => {
    expect(Object.keys(CHECKS_EN).sort()).toEqual(data.checks.map((c) => c.id).sort());
  });
  it('у каждой характеристики одна часть снаряжения, один вопрос и клетка на каждую проверку', () => {
    for (const t of [ru, en]) {
      expect(t.gear.items.map((g) => g.stat).sort()).toEqual([...STATS].sort());
      expect(t.build.asks.map((a) => a.stat).sort()).toEqual([...STATS].sort());
      expect(t.trial.strikes).toHaveLength(12);
    }
    for (const s of STATS) expect([s, GRID[s].length]).toEqual([s, data.checks.filter((c) => c.stat === s).length]);
    expect(Object.values(GRID).join('').match(/w/g)).toHaveLength(1);
  });
  it('пример ранения растит уровень так, как написано на карточке', () => {
    const weights = data.checks.filter((c) => c.stat === 'sec').map((c) => c.weight);
    // Как в приложении: доля с учётом веса и только среди проверенного.
    const points = (row: string): number => {
      const known = [...row].map((c, i) => ({ c, w: weights[i]! })).filter((x) => x.c !== 'u');
      return Math.floor((known.reduce((a, x) => a + x.w * (x.c === 'y' ? 1 : x.c === 'a' ? 0.5 : 0), 0) * 10) / known.reduce((a, x) => a + x.w, 0));
    };
    expect(ru.quest.gain).toContain(`${points(GRID.sec)} → ${points(GRID.sec.replace('w', 'y'))}`);
  });
});

describe('страницы', () => {
  it('для поиска: один h1, длина заголовков, канонический адрес и пара языков', () => {
    const titles = new Set<string>();
    for (const p of pages) {
      const html = files.get(p.name)!;
      const title = /<title>(.*?)<\/title>/.exec(html)![1]!;
      const about = /<meta name="description" content="(.*?)"/.exec(html)![1]!;
      titles.add(title).add(about);
      expect(title.length, title).toBeLessThanOrEqual(65);
      expect(about.length, about).toBeGreaterThan(110);
      expect(about.length, about).toBeLessThanOrEqual(190);
      expect(html.match(/<h1[ >]/g)).toHaveLength(1);
      expect(html).toContain(`<html lang="${p.lang}">`);
      expect(html).toContain(`<link rel="canonical" href="${SITE.url}${PATHS[p.lang][p.id]}">`);
      for (const l of LANGS) expect(html).toContain(`hreflang="${l}" href="${SITE.url}${PATHS[l][p.id]}"`);
      expect(html).toContain(`hreflang="x-default" href="${SITE.url}${PATHS.en[p.id]}"`);
      expect(files.get('sitemap.xml')).toContain(`<loc>${SITE.url}${PATHS[p.lang][p.id]}</loc>`);
    }
    expect(titles.size).toBe(pages.length * 2);
  });
  it('разметка читается и не обещает цен и оценок', () => {
    for (const p of pages) {
      const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(files.get(p.name)!)![1]!;
      expect(JSON.parse(json)).toHaveProperty('@graph');
      expect(json).not.toMatch(/aggregateRating|"offers"|"review"/);
    }
  });
  it('весь текст виден без скриптов', () => {
    for (const p of pages) {
      const t = copy[p.lang];
      const text = plain(files.get(p.name)!);
      const want = p.id === 'home'
        ? [t.hero.left, t.hero.right, t.hero.pitch, t.hero.lead, t.how.caption, ...t.how.steps.flatMap((x) => [x.h, x.p]), t.how.limits, ...t.versus.rows.flatMap((r) => [r.what, r.chat, r.app]), ...(SITE.download ? [] : [t.run.text]), ...t.cuts.items.flatMap((c) => [c.out, c.now]), ...t.gear.items.flatMap((g) => [g.gear, g.name, g.text, ...g.checks]), ...t.proof.rows.flatMap((r) => [r.says, r.verdict]), ...t.trial.strikes.map((s) => s.text), ...t.quest.steps, ...t.self.fixed.map((f) => f.q), ...t.faq.items.flatMap((f) => [f.q, f.a])]
        : p.id === 'checks' ? [t.checks.lead, ...Object.values(t.checks.how), ...(p.lang === 'ru' ? data.checks.map((c) => c.title) : Object.values(CHECKS_EN))]
          : [t.tests.lead, ...t.tests.parts.flatMap((x) => [x.h, ...x.p, x.code ?? ''])];
      for (const s of want) expect(text).toContain(unescape(s));
    }
  });
  it('ссылка на запуск ведёт к настоящему разделу README, снимки лежат на месте', () => {
    for (const lang of LANGS) {
      const [url, hash] = RUN[lang].split('#');
      const titles = [...readFileSync(url!.replace(`${SITE.repo}/blob/main/`, ''), 'utf8').matchAll(/^## (.+)$/gm)].map((m) => m[1]!.toLowerCase().replaceAll(' ', '-'));
      expect(titles).toContain(hash);
      const name = `${PATHS[lang].home.slice(1)}index.html`;
      const shots = [...files.get(name)!.matchAll(/srcset="([^"]+)"/g)].map((m) => m[1]!);
      expect(shots).toHaveLength(1);
      for (const s of shots) expect(existsSync(join(out, name, '..', s)), s).toBe(true);
    }
  });
  it('снимок приложения на сайте сделан из нынешнего docs/images/hero.png', () => {
    const now = createHash('sha256').update(readFileSync('docs/images/hero.png')).digest('hex').slice(0, 16);
    expect(JSON.parse(readFileSync('site/assets/app.json', 'utf8')), 'npm run site:og').toEqual({ from: now });
  });
  it('появилась готовая сборка — главная зовёт скачать её, а не исходники', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prpg-site-dl-'));
    const was = SITE.download;
    SITE.download = 'https://example.com/ProductRPG.dmg';
    try {
      const built = await buildSite(dir);
      for (const lang of LANGS) {
        const html = built.get(`${PATHS[lang].home.slice(1)}index.html`)!;
        expect(html).toContain(`data-run="${SITE.download}"`);
        for (const s of [RUN[lang], copy[lang].run.text, copy[lang].hero.run]) expect(html).not.toContain(s);
      }
    } finally { SITE.download = was; rmSync(dir, { recursive: true, force: true }); }
  });
  it('главная весит меньше 500 КБ, как обещает сама страница', () => {
    for (const lang of LANGS) {
      const name = `${PATHS[lang].home.slice(1)}index.html`;
      const html = files.get(name)!;
      const own = [...html.matchAll(/<(?:link rel="(?:stylesheet|preload|icon)"|script|img)[^>]*?(?:href|src)="([^"]+)"/g)].map((m) => join(out, name, '..', m[1]!));
      expect([join(out, name), ...own].reduce((a, f) => a + statSync(f).size, 0)).toBeLessThan(500_000);
    }
  });
  it('ссылки и файлы внутри сайта существуют, чужого ничего не грузится', () => {
    for (const [name, html] of files) {
      if (!name.endsWith('.html')) continue;
      for (const m of html.matchAll(/<(a|link|script|img)\b[^>]*?(?:href|src)="([^"]+)"[^>]*>/g)) {
        const [tag, kind, href] = [m[0], m[1]!, m[2]!];
        if (/^https?:/.test(href)) { expect(kind === 'a' || /rel="(canonical|alternate)"/.test(tag), tag).toBe(true); continue; }
        const [full, hash] = href.split('#');
        if (full!.startsWith('/')) expect(full!.startsWith(`${BASE}/`), `${name} → ${href}`).toBe(true);
        const path = full!.startsWith('/') ? full!.slice(BASE.length) : full;
        let file = path ? join(path.startsWith('/') ? '' : join(name, '..'), path) : name;
        if (path && (path.endsWith('/') || path === './')) file = join(file, 'index.html');
        file = file.replace(/^\//, '');
        expect(existsSync(join(out, file)), `${name} → ${href}`).toBe(true);
        if (hash) expect(readFileSync(join(out, file), 'utf8'), `${name} → ${href}`).toContain(`id="${hash}"`);
      }
    }
    expect([...files].find(([n]) => n.endsWith('.css'))![1]).not.toMatch(/url\(["']?https?:/);
  });
});

describe('свой герой', () => {
  const replies: Reply[] = ['proof', 'word', 'no', 'unknown', 'proof', 'proof', 'no', 'proof', 'word', 'proof'];
  it('ссылка хранит героя целиком, испорченная не ломает страницу', () => {
    const hero = { beast: 'owl', hue: 'violet', name: 'Мой & <b>№1</b>', replies } as const;
    expect(decode(encode({ ...hero, replies }), 10)).toEqual(hero);
    for (const bad of ['', '#faq', '#h=cat.violet.pppppppppp', '#h=owl.black.pppppppppp', '#h=owl.violet.ppp', '#h=owl.violet.xxxxxxxxxx']) expect(decode(bad, 10)).toBeNull();
    expect(decode('#h=owl.violet.pppppppppp&n=%E0%A4%A', 10)).toMatchObject({ name: '' });
    expect(decode(`#h=owl.violet.pppppppppp&n=${encodeURIComponent('Мой\u202Eлесон\u0007')}`, 10)).toMatchObject({ name: 'Мойлесон' });
    expect(cleanName(' a\u200Bb ')).toBe('ab');
  });
  it('ссылка из десяти ответов открывается и теперь, когда вопросов двенадцать', () => {
    const total = ru.build.asks.length;
    expect(total).toBe(12);
    expect(decode('#h=owl.violet.pwnuppnpwp', total)?.replies).toEqual(replies);
    expect(decode('#h=owl.violet.pwnuppnpwppp', total)?.replies).toHaveLength(total);
    expect(decode('#h=owl.violet.pwnuppnpwpp', total)).toBeNull();
    expect(ru.build.result(5, replies.length)).toContain('10');
  });
  const wounds = ru.build.asks.map((a) => a.wound);
  it('первым чинят опасное «нет», потом любое «нет», потом неизвестное, потом сказанное на слово', () => {
    expect(firstFix(replies, wounds)).toBe(2);
    expect(firstFix(['proof', 'proof', 'no', 'unknown', 'proof', 'proof', 'no'], [false, true, false, false, false, false, true])).toBe(6);
    expect(firstFix(['proof', 'word', 'unknown'])).toBe(2);
    expect(firstFix(['proof', 'word'])).toBe(1);
    expect(firstFix(['proof'])).toBeNull();
  });
  it('трещина рисуется только за опасное «нет», и опасны те же проверки, что в приложении', () => {
    const stats = ru.build.asks.map((a) => a.stat);
    expect(lookOf({ beast: 'owl', hue: 'blue', replies: [] }, stats).mode).toBe('fog');
    expect(lookOf({ beast: 'owl', hue: 'blue', replies: ['no', 'no', 'no'] }, stats, wounds).wounds).toEqual(['sec', 'arm']);
    expect(stats.filter((_, i) => wounds[i])).toEqual(['sec', 'arm', 'ai']);
    for (const id of ['Б1', 'Н6', 'М3']) expect(data.checks.find((c) => c.id === id)).toMatchObject({ wound: true });
  });
});
