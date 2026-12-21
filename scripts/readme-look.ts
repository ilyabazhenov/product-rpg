/** Картинки README: разметка без Chrome и без шрифтов, поэтому тест может сверить её с тем, что нарисовано в docs/images. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LANGS, type Lang } from '../site/config.ts';
import { CRACKS, draw, FIGHTER, floor, SHINY, VIEW, wall, type Look } from '../site/look.ts';
import { GRID } from '../site/pages/home.ts';
import { COPY, face } from '../site/pages/parts.ts';
import type { Stat } from '../src/core/types.ts';

/** До этой ширины окна README показывает узкие картинки: рядом с колонкой ещё стоит боковая, и на широких текст был бы мельче 12. */
export const NARROW = 1165;
/** Ширина рисунка и самая малая ширина, на которой его видят в README: в окне чуть шире NARROW и на телефоне в 390 точек. */
export const WIDE = { canvas: 838, shown: 723 };
export const PHONE = { canvas: 360, shown: 324 };
export interface Picture { name: string; canvas: number; html: string }

/** Подписи, которых нет на сайте. Лупа находит только то, что приложение рисует трещиной: проверки с `wound` в checks/app.json. */
export const FINDS: { stat: Stat; check: string; text: Record<Lang, string>; at: [number, number] }[] = [
  { stat: 'sec', check: 'Б1', text: { en: 'The database key is sitting in the code', ru: 'Ключ от базы лежит прямо в коде' }, at: CRACKS.sec! },
  { stat: 'arm', check: 'Н6', text: { en: 'It closed mid-save, and the data was gone', ru: 'Сбой посреди записи — данные пропали' }, at: CRACKS.arm! },
  { stat: 'prt', check: 'П5', text: { en: 'A path from your own Mac is in the code', ru: 'В коде остался путь с вашего Mac' }, at: [70, 238] },
  { stat: 'rel', check: 'Р3', text: { en: 'The new version can’t open old data', ru: 'Новая версия не открывает старые данные' }, at: CRACKS.rel! },
];
const WORDS: Record<Lang, { made: string; green: string; through: (n: number) => string }> = {
  en: { made: 'A made-up hero', green: 'Tests are green.', through: (n) => `${n} bugs walked right past the tests.` },
  ru: { made: 'Герой выдуман', green: 'Тесты зелёные.', through: (n) => `Тесты не заметили ошибок: ${n}.` },
};

const INK = '#1b1c1e';
const PAPER = '#fdfdfc';
const GOLD = '#f0ab3c';
const DEEP = '#dc9628';
const CRACKED: Look = { ...SHINY, levels: { ...SHINY.levels, sec: 2, arm: 5, rel: 3, prt: 5 }, wounds: FINDS.map((f) => f.stat) };
const OWL: Look = { beast: 'owl', hue: 'violet', levels: { sec: 7, arm: 6, tst: 8, ui: 5, sp: 3, rel: 4, arc: 8, stk: 9, agt: 6, prt: 4, ai: 5, use: 4 }, wounds: ['sec'] };
const MARK = readFileSync('docs/brand/logos/mark-mono-small.svg', 'utf8').trim();
const mark = (size: number): string => MARK.replace(/width="1024" height="1024"/, `width="${size}" height="${size}"`);
const fig = (l: Look, id: string, css: string): string => `<svg viewBox="${VIEW}" overflow="visible" style="position:absolute;${css}">${draw(l, id)}</svg>`;
const gearOf = (lang: Lang, stat: Stat): { gear: string; name: string } => COPY[lang].gear.items.find((g) => g.stat === stat)!;
/** Три строки: начало лозунга в две, конец отдельно. */
const headline = (lang: Lang): string[] => { const { left, right } = COPY[lang].hero; const w = left.split(' '); const half = Math.ceil(w.length / 2); return [w.slice(0, half).join(' '), w.slice(half).join(' '), right]; };

export const CSS = `*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent}body{font:400 17px/1.4 G;color:${INK}}
.p{position:relative;border-radius:16px;overflow:hidden}h2{font-weight:800;letter-spacing:-.045em;line-height:.98}small,.s{font-size:14px;line-height:1.35}
code{font:14px/1.35 ui-monospace,Menlo,monospace}.soft{color:#4c4e53}`;

/* ---------- шапка: лупа ходит по герою ---------- */
const SECONDS = 12;
const STOPS = [0, 0.19, 0.25, 0.44, 0.5, 0.69, 0.75, 0.94, 1];
const ROUTE = [0, 0, 1, 1, 2, 2, 3, 3, 0].map((i) => FINDS[i]!.at);
const run = (attr: string, times: number[], values: (number | string)[], extra = ''): string => `<animate attributeName="${attr}" dur="${SECONDS}s" repeatCount="indefinite" keyTimes="${times.join(';')}" values="${values.join(';')}"${extra}/>`;
const EASE = ` calcMode="spline" keySplines="${STOPS.slice(1).map(() => '.5 0 .2 1').join(';')}"`;

interface Banner { w: number; h: number; floor: number; size: number; x: number; y: number; hero: number; heroRight: number; heroBottom: number }
const BANNER: Record<'wide' | 'phone', Banner> = {
  wide: { w: WIDE.canvas, h: 400, floor: 336, size: 74, x: 40, y: 158, hero: 348, heroRight: 34, heroBottom: 34 },
  phone: { w: PHONE.canvas, h: 540, floor: 466, size: 54, x: 20, y: 114, hero: 236, heroRight: 26, heroBottom: 84 },
};

/** `still` — тот же рисунок без движения, лупа стоит на первой трещине. `fonts` — правила @font-face. */
export function banner(lang: Lang, kind: 'wide' | 'phone', fonts: string, still = false): string {
  const b = BANNER[kind];
  const phone = kind === 'phone';
  const k = b.hero / 326;
  const [cx, cy] = ROUTE[0]!;
  const lens = still ? '' : run('cx', STOPS, ROUTE.map((p) => p[0]), EASE) + run('cy', STOPS, ROUTE.map((p) => p[1]), EASE);
  const caption = FINDS.map((f, i) => {
    if (still && i > 0) return '';
    const from = i / 4;
    const [times, values] = i === 0 ? [[0, 0.2, 0.21, 0.97, 0.98, 1], [1, 1, 0, 0, 1, 1]] : [[0, from - 0.01, from, from + 0.2, from + 0.21, 1], [0, 0, 1, 1, 0, 0]];
    const name = `<tspan font-weight="800">${gearOf(lang, f.stat).gear}</tspan>`;
    const words = phone ? `<text x="${b.x}" y="${b.floor + 30}" font-size="17">${name}</text><text x="${b.x}" y="${b.floor + 52}" font-size="14">${f.text[lang]}</text>`
      : `<text x="${b.x}" y="374" font-size="19">${name}<tspan dx="12">${f.text[lang]}</tspan></text>`;
    return `<g opacity="${i === 0 ? 1 : 0}">${still ? '' : run('opacity', times, values)}${words}</g>`;
  }).join('');
  const line = b.size * 0.945;
  const title = headline(lang).map((t, i) => `<text x="${b.x - b.size * 0.04}" y="${b.y + i * line}">${t}</text>`).join('');
  const top = phone ? 20 : 36;
  const made = phone ? `<text x="${b.x}" y="${b.floor - 14}" font-size="14">${WORDS[lang].made}</text>` : `<text x="${b.w - 24}" y="388" font-size="14" text-anchor="end">${WORDS[lang].made}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.w} ${b.h}" width="${b.w}" height="${b.h}" font-family="G, system-ui, sans-serif" fill="${INK}"><style>${fonts}</style><clipPath id="r"><rect width="${b.w}" height="${b.h}" rx="16"/></clipPath><g clip-path="url(#r)" style="--figure-bg:${GOLD}"><rect width="${b.w}" height="${b.h}" fill="${GOLD}"/><rect y="${b.floor}" width="${b.w}" height="${b.h - b.floor}" fill="${DEEP}"/>
<g transform="translate(${b.x} ${top})">${mark(34)}</g><text x="${b.x + 43}" y="${top + 26}" font-size="24" font-weight="500" letter-spacing="-.5">Product<tspan font-weight="800">RPG</tspan></text>
<g font-size="${b.size}" font-weight="800" letter-spacing="${-b.size * 0.045}">${title}</g>${caption}${made}
<g transform="translate(${b.w - b.heroRight - 264 * k} ${b.h - b.heroBottom - 292 * k}) scale(${k})">${draw(SHINY, 'sh')}<clipPath id="ln"><circle r="42" cx="${cx}" cy="${cy}">${lens}</circle></clipPath><g clip-path="url(#ln)" style="--figure-bg:#f8d596"><rect x="-90" y="-90" width="460" height="480" fill="#f8d596"/>${draw(CRACKED, 'cr')}</g><circle r="42" cx="${cx}" cy="${cy}" fill="none" stroke="${INK}" stroke-width="6">${lens}</circle></g></g></svg>`;
}

/* ---------- снаряжение ---------- */
/** Часть снаряжения, точка на рисунке героя и строка подписи. */
const CALLS: [Stat, number, number, number, 'left' | 'right'][] = [['rel', 8, 14, 0, 'left'], ['ai', 0, 136, 1, 'left'], ['tst', 40, 186, 2, 'left'], ['ui', 62, 215, 3, 'left'], ['prt', 72, 238, 4, 'left'], ['sp', 100, 276, 5, 'left'], ['agt', 226, 52, 0, 'right'], ['stk', 152, 142, 1, 'right'], ['arm', 130, 180, 2, 'right'], ['sec', 196, 200, 3, 'right'], ['arc', 132, 229, 4, 'right'], ['use', 230, 268, 5, 'right']];
const bar = (n: number, right = false): string => `<span style="display:flex;gap:2px;margin-top:5px;${right ? 'justify-content:flex-end' : ''}">${Array.from({ length: 10 }, (_, i) => `<i style="width:12px;height:6px;border-radius:2px;background:${i < n ? INK : 'rgba(27,28,30,.18)'}"></i>`).join('')}</span>`;

function gear(lang: Lang, phone: boolean): string {
  const bg = `--figure-bg:${wall('violet')}`;
  const made = `<small style="position:absolute;left:${phone ? 20 : 28}px;bottom:12px">${WORDS[lang].made}</small>`;
  const label = (stat: Stat, right: boolean): string => { const g = gearOf(lang, stat); return `<b style="font-size:19px;line-height:1.15;display:block">${g.gear}</b><span style="font-size:15px;line-height:1.3;display:block">${g.name}</span>${bar(OWL.levels[stat] ?? 0, right)}`; };
  if (phone) return `<div class="p" style="background:linear-gradient(${wall('violet')} 0 276px,${floor('violet')} 276px 292px,${wall('violet')} 292px);${bg};padding:312px 20px 44px">${fig(OWL, 'gr', 'left:66px;top:22px;width:228px;height:260px')}<div style="display:grid;grid-template-columns:1fr 1fr;gap:18px 16px">${CALLS.map(([s]) => `<div>${label(s, false)}</div>`).join('')}</div>${made}</div>`;
  const k = 450 / 326;
  const left = WIDE.canvas / 2 - 145 * k;
  // Прямая к рукавице прошла бы по фонарю.
  const around = (s: Stat): string => (s === 'tst' ? 'L212 284' : '');
  const lines = CALLS.map(([s, x, y, row, side]) => { const px = left + (x + 26) * k; const py = 34 + (y + 34) * k; const from = side === 'left' ? 190 : WIDE.canvas - 190; return `<path d="M${from} ${42 + row * 78}${around(s)}L${px} ${py}" fill="none" stroke="${INK}" stroke-opacity=".5" stroke-width="1.5"/><circle cx="${px}" cy="${py}" r="4.5" fill="${PAPER}" stroke="${INK}" stroke-width="2.5"/>`; }).join('');
  return `<div class="p" style="height:518px;background:linear-gradient(${wall('violet')} 0 470px,${floor('violet')} 470px);${bg}">${fig(OWL, 'gr', `left:${left}px;top:34px;height:450px;width:${290 * k}px`)}<svg width="${WIDE.canvas}" height="518" style="position:absolute;left:0;top:0">${lines}</svg>${CALLS.map(([s, , , row, side]) => `<div style="position:absolute;top:${22 + row * 78}px;${side}:28px;width:156px;text-align:${side}">${label(s, side === 'right')}</div>`).join('')}${made}</div>`;
}

/* ---------- доказательства ---------- */
const STAMP = { proven: `solid #1f6f38;color:#1f6f38;transform:rotate(-3deg)`, wound: `solid #c23a30;color:#c23a30;transform:rotate(3deg)`, unknown: `dashed #4c4e53;color:#4c4e53;transform:rotate(-2deg)` } as const;

function proof(lang: Lang, phone: boolean): string {
  const t = COPY[lang].proof;
  const rows = t.rows.map((r) => {
    const stamp = `<p style="justify-self:${phone ? 'start' : 'end'};white-space:nowrap;border-radius:8px;padding:5px 12px;font-weight:800;font-size:19px;line-height:1.3;border:3px ${STAMP[r.face]}">${r.verdict}</p>`;
    const says = `<div><p class="s soft">${t.model}</p><p style="font-size:20px;font-weight:600;line-height:1.2;margin:1px 0 2px">${r.says}</p><code class="soft">${r.where}</code></div>`;
    const checks = `<div><p class="s soft">${t.check}</p><p style="font-size:16px;line-height:1.35">${r.program}</p></div>`;
    return phone ? `<div style="display:grid;grid-template-columns:48px 1fr;gap:10px 14px;background:${PAPER};border-radius:14px;padding:16px"><div style="width:48px">${face(r.face)}</div>${says}<i></i>${checks}<i></i>${stamp}</div>`
      : `<div style="display:grid;grid-template-columns:62px 1.4fr 1.1fr auto;gap:18px;align-items:center;background:${PAPER};border-radius:14px;padding:14px 20px"><div>${face(r.face)}</div>${says}${checks}<div style="width:168px;display:grid">${stamp}</div></div>`;
  }).join('');
  return `<div class="p" style="background:#ecebe7;padding:${phone ? '16px 16px 18px' : '28px 28px 20px'}"><div style="display:grid;gap:10px;margin-bottom:12px">${rows}</div><small class="soft" style="display:block">${t.example}</small></div>`;
}

/* ---------- двенадцать ударов ---------- */
const shield = (ok: boolean, w: number): string => `<svg viewBox="0 0 40 46" width="${w}"><path d="M20 2Q29 8 38 7V22Q37 37 20 44Q3 37 2 22V7Q11 8 20 2Z" fill="${ok ? PAPER : 'none'}" stroke="${ok ? PAPER : GOLD}" stroke-width="2.6"${ok ? '' : ' stroke-dasharray="4 3"'}/>${ok ? '<path d="M12 23l6 6l11-12" fill="none" stroke="#0e5f63" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>' : `<path d="M22 8L16 19L25 25L17 37" fill="none" stroke="${GOLD}" stroke-width="4" stroke-linejoin="round"/>`}</svg>`;

function strikes(lang: Lang, phone: boolean): string {
  const t = COPY[lang].trial;
  const blocked = t.strikes.filter((s) => s.by !== null).length;
  const title = `<h2 style="font-size:${phone ? 38 : 48}px">${WORDS[lang].green}<br>${t.result(blocked, t.strikes.length)}</h2>`;
  const grid = `<div style="display:grid;grid-template-columns:repeat(6,${phone ? 42 : 52}px);gap:${phone ? '10px 13px' : '12px 16px'};margin:${phone ? '22px 0 18px' : '26px 0 20px'}">${t.strikes.map((s) => shield(s.by !== null, phone ? 42 : 52)).join('')}</div>`;
  const note = `<p style="font-size:18px;line-height:1.3">${WORDS[lang].through(t.strikes.length - blocked)}</p><small style="display:block;margin-top:6px;color:#cfe3e3">${t.demo}</small>`;
  const box = `background:#0e5f63;color:${PAPER};--figure-bg:#0e5f63`;
  return phone ? `<div class="p" style="${box};padding:24px 20px 262px">${title}${grid}${note}${fig(FIGHTER, 'ft', 'left:82px;bottom:20px;width:196px;height:220px')}</div>`
    : `<div class="p" style="${box};height:400px"><div style="position:absolute;left:36px;top:36px;width:450px">${title}${grid}${note}</div>${fig(FIGHTER, 'ft', 'right:26px;bottom:26px;width:302px;height:340px')}</div>`;
}

/* ---------- все проверки, одно задание ---------- */
const CELL: Record<string, string> = { y: INK, a: `linear-gradient(90deg,${INK} 50%,#d2d0ca 50%)`, n: '#b9b7b0', u: `repeating-linear-gradient(-45deg,#b5b3ac 0 2px,${PAPER} 2px 6px);box-shadow:inset 0 0 0 1px #b5b3ac`, w: '#c23a30' };
const cell = (kind: string, w: number, h: number): string => `<i style="flex:none;width:${w}px;height:${h}px;border-radius:4px;background:${CELL[kind]}"></i>`;

function task(lang: Lang, phone: boolean): string {
  const t = COPY[lang].quest;
  const [w, h, gap] = phone ? [15, 16, 3] : [27, 18, 5];
  const rows = COPY[lang].gear.items.map((g) => `<span style="font-size:14px;line-height:1.3">${g.name}</span><span style="display:flex;gap:${gap}px">${[...GRID[g.stat]].map((c) => cell(c, w, h)).join('')}</span>`).join('');
  const legend = ([['y', 'yes'], ['a', 'almost'], ['n', 'no'], ['u', 'unknown'], ['w', 'wound']] as const).map(([c, k]) => `<span class="s" style="display:inline-flex;gap:6px;align-items:center">${cell(c, 18, 12)}${t.legend[k]}</span>`).join('');
  const grid = `<div style="background:${PAPER};border-radius:14px;padding:${phone ? '16px' : '18px 20px'}"><div style="display:grid;grid-template-columns:auto auto;justify-content:space-between;gap:6px ${phone ? 8 : 14}px;align-items:center">${rows}</div><div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:14px">${legend}</div></div>`;
  const card = `<div style="background:#c23a30;color:${PAPER};border-radius:14px;padding:22px"><p class="s">${t.label}</p><p style="font-size:26px;font-weight:800;line-height:1.1;letter-spacing:-.025em;margin:8px 0 10px">${t.name}</p><p>${t.why}</p><p style="font-weight:700;margin-top:12px">${t.gain}</p></div>`;
  return `<div class="p" style="background:#f8d596;padding:${phone ? 16 : 28}px"><div style="display:grid;${phone ? '' : 'grid-template-columns:auto 1fr;'}gap:${phone ? 12 : 24}px;align-items:center">${grid}${card}</div><small style="display:block;margin-top:12px">${t.sample}</small></div>`;
}

/** Картинка для ссылок в соцсетях, её загружают в настройках репозитория: 1280×640. */
export const social = (): string => { const l = headline('en'); return `<div style="position:relative;width:1280px;height:640px;overflow:hidden;background:linear-gradient(${GOLD} 0 540px,${DEEP} 540px);--figure-bg:${GOLD}"><div style="position:absolute;left:72px;top:60px;display:flex;gap:14px;align-items:center;font-size:38px;font-weight:500;letter-spacing:-.02em">${mark(54)}<span>Product<b style="font-weight:800">RPG</b></span></div><h2 style="position:absolute;left:68px;top:170px;font-size:112px;line-height:.94">${l.join('<br>')}</h2>${fig(CRACKED, 'so', 'right:56px;bottom:64px;width:480px;height:540px')}<p style="position:absolute;right:56px;bottom:22px;font-size:22px">${WORDS.en.made}</p></div>`; };

export const pictures = (lang: Lang): Picture[] => [WIDE, PHONE].flatMap(({ canvas }) => { const phone = canvas === PHONE.canvas; const end = phone ? '-phone' : ''; return [{ name: `gear${end}`, canvas, html: gear(lang, phone) }, { name: `proof${end}`, canvas, html: proof(lang, phone) }, { name: `strikes${end}`, canvas, html: strikes(lang, phone) }, { name: `task${end}`, canvas, html: task(lang, phone) }]; });

/** Отпечаток всего, что нарисовано. Номера внутренних имён в лицах Пруфа зависят от порядка вызовов, их убираем. */
export const print = (): string => createHash('sha256').update([CSS, social(), ...LANGS.flatMap((l) => [banner(l, 'wide', ''), banner(l, 'phone', ''), ...pictures(l).map((p) => p.html)])].join('\n').replace(/\b(C[BF]\d+)x\d+/g, '$1')).digest('hex').slice(0, 16);
