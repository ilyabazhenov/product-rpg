import type { Beast, Hue, Stat } from '../../core/types.ts';
import { GOLD, headGroup, INK, mix, PAPER, paint, type Paint } from './paint.ts';

const EMBLEM: Record<Beast, string> = {
  owl: 'M103 170v10M111 163v24M120 157v36M129 163v24M137 170v10', hare: 'M106 163h28v24h-28ZM106 171h28M113 158v7M127 158v7', fox: 'M120 156v36M104 178q4 13 16 13q12 0 16 -13M112 166h16',
  bear: 'M120 160a8 8 0 1 0 .1 0M120 176v16M120 184h7', deer: 'M105 182q9 -20 15 -7q6 13 15 -7M120 190h.1', raccoon: 'M104 168h22l-6 -6M136 182h-22l6 6', imp: 'M110 162l-9 12l9 12M130 162l9 12l-9 12',
};
const BODY = 'M82 136Q120 112 158 136Q166 184 154 232Q120 244 86 232Q74 184 82 136Z';
const CRACK = 'M14 -44L6 -24L20 -12L8 6L18 20L10 36';

type Metal = readonly [string, string, string];
/** Вещь, о которой нет данных: не цвет героя и не цвет металла, чтобы её не приняли ни за слабую, ни за целую. */
const PALE: Paint = { H: '#d3d1ca', D: '#bfbcb4', L: '#e0dfd9', P: '#efeeea', I: '#a8a59d', G: '#c9c6be' };
const PALE_METAL: Metal = ['#e6e5e0', '#dad8d2', '#b9b6ae'];
export type Mode = 'ok' | 'dim' | 'fog';
export type Levels = Partial<Record<Stat, number | null>>;
export interface KnightOptions { beast: Beast; hue: Hue; levels: Levels; wounds?: readonly Stat[]; /** О чём нет данных: ответов мало или не спрашивали. */ unsure?: readonly Stat[]; mode?: Mode; id: string }

const n0 = (x: number): string => x.toFixed(0);
const n1 = (x: number): string => x.toFixed(1);
const part = (stat: Stat, inner: string): string => (inner ? `<g data-part="${stat}">${inner}</g>` : '');
const crack = (d: string, wide: number, thin: number): string => `<g data-crack=""><path d="${d}" stroke="${INK}" stroke-width="${wide}" fill="none" stroke-linejoin="round"/><path d="${d}" stroke="${PAPER}" stroke-width="${thin}" fill="none" stroke-linejoin="round"/></g>`;

/** Уровень, на котором рисуем вещь без данных: средняя, без украшений. */
export const UNSURE_LEVEL = 4;

/** Размеры, которые растут с уровнем. По ним же `points.ts` ставит точки подписей. */
export const bannerLeft = (level: number): number => 36 - Math.min([0, 14, 24, 34, 44, 54, 62, 70, 78, 84, 90][level]!, 54);
export const BANNER_LOW = [0, 26, 30, 36, 44, 52, 60, 66, 72, 78, 84] as const;
export const lanternScale = (level: number): number => 0.8 + level * 0.025;
export const bagScale = (level: number): number => 0.82 + level * 0.034;
export const pauldronRadius = (level: number): number => 14 + level * 1.1;
export const shieldPlace = (level: number): { x: number; y: number; k: number } => ({ x: 182 + Math.max(0, level - 4) * 2.6, y: 196, k: 0.62 + level * 0.05 });

export function shield(x: number, y: number, k: number, level: number, c: Paint, m: Metal, wound: boolean, id: string): string {
  const p = 'M0 -50Q22 -38 42 -38Q46 26 0 56Q-46 26 -42 -38Q-22 -38 0 -50Z';
  const inside = level >= 5 ? `<path d="M0 -38V43M-33 -2H33" stroke="${c.P}" stroke-width="6" opacity=".9"/>${level >= 7 ? `<circle r="12" cy="-2" fill="${c.G}"/>` : ''}`
    : `<path d="M-16 -8L0 8L16 -8" stroke="${c.P}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
  return `<g transform="translate(${x} ${y}) scale(${k.toFixed(2)})"><clipPath id="${id}s"><path d="${p}"/></clipPath><path d="${p}" fill="${m[1]}"/><path d="M0 -38Q18 -28 32 -28Q35 20 0 43Q-35 20 -32 -28Q-18 -28 0 -38Z" fill="${c.H}"/><g clip-path="url(#${id}s)"><path d="M0 -60H60V70H0Z" fill="${INK}" opacity=".13"/></g>${inside}<path d="${p}" fill="none" stroke="${m[2]}" stroke-width="3.5"/>${wound ? crack(CRACK, 9, 4) : ''}</g>`;
}

function banner(level: number, c: Paint, m: Metal, torn: boolean): string {
  const pole = `<path d="M36 -18V286" stroke="${m[2]}" stroke-width="5" stroke-linecap="round"/><circle cx="36" cy="-22" r="6" fill="${level >= 6 ? c.G : m[1]}"/>`;
  const x = bannerLeft(level);
  const h = BANNER_LOW[level]!;
  if (torn) {
    // Клочья той же величины, что и целое: иначе ранение у слабого героя выглядело бы прибавкой.
    const p = (a: number, b: number): string => `${n1(33 - (33 - x) * a)} ${n1(-10 + (h + 10) * b)}`;
    return `${pole}<path d="M33 -10Q${p(0.5, -0.17)} ${p(0.96, 0)}L${p(0.74, 0.2)}L${p(1, 0.36)}L${p(0.66, 0.5)}L${p(0.88, 0.78)}L${p(0.6, 0.68)}L${p(0.56, 1)}L${p(0.36, 0.7)}L${p(0.2, 0.92)}L${p(0, 0.74)}ZM${p(0.34, 0.3)}L${p(0.2, 0.42)}L${p(0.32, 0.56)}L${p(0.48, 0.42)}Z" fill="${c.H}" fill-rule="evenodd"/><path d="M33 -10Q${p(0.5, -0.17)} ${p(0.96, 0)}L${p(0.84, 0.11)}Q${p(0.5, 0.02)} ${p(0, 0.18)}Z" fill="${c.D}"/>`;
  }
  const mid = n0((33 + x) / 2);
  return `${pole}<path d="M33 -10Q${mid} -20 ${x} -8V${h}L${mid} ${h - 12}L33 ${h}Z" fill="${c.H}"/><path d="M33 -10Q${mid} -20 ${x} -8V2Q${mid} -8 33 2Z" fill="${c.D}"/>${level >= 7 ? `<circle cx="${mid}" cy="${n0(h / 2 + 4)}" r="9" fill="${c.G}"/>` : ''}`;
}

/** Подол порванного плаща висит лоскутами, между ними видно место, где стоит герой. */
function rags(w: number, y: number, c: Paint): string {
  const l = 120 - w - 12;
  const r = 120 + w + 12;
  // Не выше пояса, иначе лоскуты спрячутся за телом, и не ниже земли.
  const b = Math.min(246, Math.max(232, y));
  const p = (x: number, dy: number): string => `L${n0(x)} ${b + dy}`;
  return `<path d="M92 122Q${n0(120 - w)} 150 ${n0(l + 6)} ${b - 34}${p(l - 14, 14)}${p(l + 4, -12)}${p(l + 8, 36)}${p(l + 24, -10)}${p(l + 34, 24)}${p(108, -12)}${p(120, 12)}${p(132, -12)}${p(r - 34, 24)}${p(r - 25, -8)}${p(r - 9, 38)}${p(r - 4, -12)}${p(r + 14, 18)}${p(r - 6, -34)}Q${n0(120 + w)} 150 148 122Z" fill="${c.D}"/>`;
}

function cape(level: number, c: Paint, torn: boolean): string {
  const y = [0, 206, 212, 220, 228, 236, 244, 252, 260, 266, 270][level]!;
  const w = 40 + level * 3.4;
  if (torn) return rags(w, y, c);
  const hem = `${n0(120 - w - 12)} ${y}Q${n0(120 - w + 14)} ${y + 12} 120 ${y + 4}Q${n0(120 + w - 14)} ${y + 12} ${n0(120 + w + 12)} ${y}`;
  return `<path d="M92 122Q${n0(120 - w)} 150 ${hem}Q${n0(120 + w)} 150 148 122Z" fill="${c.D}"/>`
    + (level >= 5 ? `<path d="M${hem}" fill="none" stroke="${c.G}" stroke-width="5" stroke-linecap="round"/>` : '')
    + (level >= 7 ? [120 - w + 2, 120 - w + 20, 120 + w - 20, 120 + w - 2].map((x) => `<circle cx="${n0(x)}" cy="${y - 14}" r="3.2" fill="${c.G}"/>`).join('') : '');
}

function boots(level: number, c: Paint, m: Metal, wound: boolean): string {
  return [-1, 1].map((s) => {
    const x = 120 + s * 20;
    const wings = level < 3 ? 0 : level < 5 ? 1 : level < 8 ? 2 : 3;
    let out = `<rect x="${x - 11}" y="222" width="22" height="46" fill="${m[2]}"/><path d="M${x - 13} 250h26v24${s > 0 ? 'q14 2 16 14h-42Z' : 'v14h-42q2 -12 16 -14Z'}" fill="${c.I}"/><rect x="${x - 13}" y="250" width="26" height="6" fill="${level >= 5 ? c.G : m[1]}"/>`;
    for (let k = 0; k < wings; k++) {
      const y = 262 + k * 8;
      const l = 20 + level * 1.6 - k * 6;
      out += `<path d="M${x + s * 13} ${y + 6}Q${n0(x + s * (13 + l * 0.6))} ${y} ${n0(x + s * (13 + l))} ${n0(y - 14 - l * 0.25)}Q${n0(x + s * (13 + l * 0.55))} ${y - 10} ${x + s * 13} ${y - 4}Z" fill="${c.L}" stroke="${c.D}" stroke-width="1.5" stroke-linejoin="round"/>`;
    }
    return out + (wound && s < 0 ? crack(`M${x - 2} 254L${x + 4} 262L${x - 4} 270L${x + 2} 282`, 5, 2) : '');
  }).join('');
}

function glove(level: number, c: Paint, m: Metal, wound: boolean): string {
  if (level < 4) return wound ? crack('M38 180L46 188L38 194L46 202', 5, 2) : '';
  const k = 12 + level * 0.55;
  const q = (x: number, y: number, w: number): string => `${n1(x + 0.804 * w)} ${n1(y + 0.595 * w)}`;
  return `<circle cx="42" cy="190" r="12.5" fill="${m[1]}" stroke="${m[2]}" stroke-width="2"/><path d="M${q(67, 157, -k)}Q74.0 156.0 ${q(67, 157, k)}L${q(46, 185, 8.5)}Q46 188 ${q(46, 185, -8.5)}Z" fill="${m[0]}" stroke="${m[2]}" stroke-width="2" stroke-linejoin="round"/><path d="M${q(60.5, 165.5, k * 0.78)}L${q(60.5, 165.5, -k * 0.78)}" stroke="${m[2]}" stroke-width="2"/>${level >= 7 ? `<circle cx="53" cy="176" r="2.8" fill="${c.G}"/>` : ''}${wound ? crack('M62 152L58 162L66 168L58 178', 5, 2) : ''}`;
}

function pauldrons(level: number, c: Paint, m: Metal, rust: boolean): string {
  const r = pauldronRadius(level);
  const [a, b, line] = rust ? [mix(m[0], '#b5541c', 0.45), mix(m[1], '#8f3f14', 0.55), '#7a3a18'] : m;
  return [84, 156].map((x) => `<path d="M${n0(x - r)} 146A${n1(r)} ${n1(r)} 0 0 1 ${n0(x + r)} 146Q${x} 156 ${n0(x - r)} 146Z" fill="${x > 120 ? b : a}" stroke="${line}" stroke-width="2"/>${rust
    ? `<circle cx="${x - 7}" cy="139" r="2.6" fill="${line}"/><circle cx="${x + 5}" cy="136" r="1.8" fill="${line}"/><circle cx="${x + 8}" cy="143" r="2.2" fill="${line}"/>` : level >= 7 ? `<circle cx="${x}" cy="141" r="2.6" fill="${c.G}"/>` : ''}`).join('');
}

/** Спутник — «Агенты»: появляется со второго уровня, крылья с пятого, золото с седьмого. */
function companion(level: number, c: Paint, wound: boolean): string {
  const at = '<g transform="translate(226 62)">';
  if (level < 2) return `${at}<circle r="15" fill="none" stroke="${c.L}" stroke-width="2.5" stroke-dasharray="4 5" stroke-linecap="round"/></g>`;
  const wings = level >= 5 ? `<path d="M-11 -4Q-30 -22 -34 -4Q-30 8 -12 6ZM11 -4Q30 -22 34 -4Q30 8 12 6Z" fill="${c.L}" stroke="${c.D}" stroke-width="1.5" stroke-linejoin="round"/>` : '';
  const crown = level >= 7 ? `<path d="M-9 -15L-9 -25L-3 -20L0 -27L3 -20L9 -25L9 -15Z" fill="${c.G}"/>` : `<path d="M0 -15V-22" stroke="${c.D}" stroke-width="2.5" stroke-linecap="round"/><circle cy="-24" r="3" fill="${c.D}"/>`;
  return `${at}${wings}${crown}<circle r="16" fill="${c.H}"/><path d="M0 -16A16 16 0 0 1 0 16Q9 0 0 -16Z" fill="${INK}" opacity=".13"/><circle cx="-5.5" cy="-1" r="3.6" fill="${c.P}"/><circle cx="5.5" cy="-1" r="3.6" fill="${c.P}"/><circle cx="-5" cy="-.6" r="1.8" fill="${c.I}"/><circle cx="6" cy="-.6" r="1.8" fill="${c.I}"/><path d="M-3 17q3 8 6 0" fill="none" stroke="${c.D}" stroke-width="2.5" stroke-linecap="round"/>${wound ? crack('M6 -16L2 -8L9 -3L3 5L8 13', 5, 2) : ''}</g>`;
}

/** Сумка у пояса — «Переносимость»: со второго уровня, с пятого торчит карта, с седьмого застёжка золотая. Порванная — ранение. */
function bag(level: number, c: Paint, m: Metal, wound: boolean): string {
  const k = bagScale(level);
  const [skin, seam] = c === PALE ? [PALE.H, PALE.D] : ['#8a5a34', '#6b4326'];
  const at = `<g transform="translate(72 234) rotate(-5) scale(${k.toFixed(2)})">`;
  if (level < 2 && !wound) return `${at}<path d="M-17 -12H17V12Q0 18 -17 12Z" fill="none" stroke="${c.L}" stroke-width="2.5" stroke-dasharray="4 5" stroke-linecap="round"/></g>`;
  const map = level >= 5 ? `<path d="M-13 -26H5V-8H-13Z" fill="${c.P}" stroke="${m[2]}" stroke-width="1.8" stroke-linejoin="round"/><path d="M-9 -20l5 3l5 -4" fill="none" stroke="${c.H}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` : '';
  return `${at}<path d="M15 -12L30 -20" stroke="${c.I}" stroke-width="5" stroke-linecap="round"/>${map}<path d="M-18 -13H18V11Q0 19 -18 11Z" fill="${skin}" stroke="${seam}" stroke-width="2" stroke-linejoin="round"/><path d="M-18 -13H18V-2Q0 8 -18 -2Z" fill="${seam}"/><rect x="-5" y="-4" width="10" height="11" rx="2" fill="${level >= 7 ? c.G : m[1]}"/>${wound ? crack('M10 -12L5 -4L12 2L6 14', 5, 2) : ''}</g>`;
}

/** Фонарь на древке знамени — «ИИ»: со второго уровня, с пятого светит, с седьмого крышка золотая. Разбитое стекло — ранение. */
function lantern(level: number, c: Paint, m: Metal, wound: boolean): string {
  const at = `<path d="M36 106H10V114" fill="none" stroke="${m[2]}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><g transform="translate(10 134) scale(${lanternScale(level).toFixed(2)})">`;
  if (level < 2 && !wound) return `${at}<path d="M-13 -14H13V18H-13Z" fill="none" stroke="${c.L}" stroke-width="2.5" stroke-dasharray="4 5" stroke-linecap="round"/></g>`;
  const f = 0.55 + level * 0.06;
  const rays = level >= 5 ? `<circle r="27" cy="3" fill="${c.G}" opacity="${level >= 8 ? 0.3 : 0.2}"/>` : '';
  return `${at}${rays}<path d="M-14 -12H14L17 18H-17Z" fill="${c.P}" stroke="${m[2]}" stroke-width="2.5" stroke-linejoin="round"/><path transform="translate(0 15) scale(${f.toFixed(2)})" d="M0 -24Q12 -9 7 -2Q4 2 0 2Q-4 2 -7 -2Q-12 -9 0 -24Z" fill="${c.G}"/><path d="M0 -12V18" stroke="${m[2]}" stroke-width="1.6" opacity=".55"/><path d="M-10 -21H10L16 -11H-16Z" fill="${level >= 7 ? c.G : m[1]}" stroke="${m[2]}" stroke-width="2" stroke-linejoin="round"/><rect x="-18" y="17" width="36" height="6" rx="2" fill="${m[1]}" stroke="${m[2]}" stroke-width="2"/>${wound ? crack('M6 -12L0 -3L8 3L1 10L6 18', 5, 2) : ''}</g>`;
}

/** Меч, воткнутый в землю, — «Польза»: со второго уровня, клинок растёт, с пятого дол, с седьмого рукоять золотая. */
function sword(level: number, c: Paint, m: Metal): string {
  const top = 258 - level * 2.6;
  const w = 5 + level * 0.35;
  const at = '<g transform="translate(-13 0) rotate(7 238 288)">';
  if (level < 2) return `${at}<path d="M232 288V246H226M244 288V246H250M238 246V230" fill="none" stroke="${c.L}" stroke-width="2.5" stroke-dasharray="4 5" stroke-linecap="round"/></g>`;
  const gold = level >= 7 ? c.G : m[1];
  return `${at}<path d="M${n1(238 - w)} ${n1(top)}H${n1(238 + w)}V280L238 290L${n1(238 - w)} 280Z" fill="${m[0]}" stroke="${m[2]}" stroke-width="2" stroke-linejoin="round"/>${level >= 5 ? `<path d="M238 ${n1(top + 6)}V270" stroke="${m[2]}" stroke-width="2.4" stroke-linecap="round"/>` : ''}<rect x="222" y="${n1(top - 6)}" width="32" height="7" rx="3" fill="${gold}" stroke="${m[2]}" stroke-width="1.6"/><path d="M238 ${n1(top - 7)}V${n1(top - 24)}" stroke="${c.D}" stroke-width="7" stroke-linecap="round"/><circle cx="238" cy="${n1(top - 28)}" r="5.5" fill="${gold}" stroke="${m[2]}" stroke-width="1.6"/></g>`;
}

const ROPE = '#d9b77c';
const ROPE_EDGE = '#7d5a2c';
/** Пояс лопнул, вместо него верёвка с узлом. */
function rope(id: string): string {
  const round = 'M70 224Q120 238 170 224';
  const ends = 'M117 232L104 250M123 232L135 247';
  const line = (d: string, color: string, width: number): string => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
  const twist = [88, 97, 106, 134, 143, 152].map((x) => `M${x - 3} ${n0(234 - Math.abs(x - 120) * 0.12)}l6 -7`).join('');
  return `<g clip-path="url(#${id}b)">${line(round, ROPE_EDGE, 11)}${line(round, ROPE, 7)}${line(twist, ROPE_EDGE, 2)}</g>${line(ends, ROPE_EDGE, 9)}${line(ends, ROPE, 5)}<ellipse cx="120" cy="231" rx="10" ry="8" fill="${ROPE}" stroke="${ROPE_EDGE}" stroke-width="2.4"/>${line('M114 228q6 5 12 6', ROPE_EDGE, 2)}`;
}

/** Рыцарь: каждая характеристика — часть снаряжения. `dim` — проверки устарели, `fog` — не изучен. Вещь без данных бледная. */
export function knight({ beast, hue, levels, wounds = [], unsure = [], mode = 'ok', id }: KnightOptions): string {
  const fog = mode === 'fog';
  let c = paint(hue);
  let m: Metal = ['#d9d7d0', '#b4b1a8', '#85827a'];
  if (mode === 'dim') {
    const g = '#b9b6ae';
    c = { H: mix(c.H, g, 0.62), D: mix(c.D, g, 0.62), L: mix(c.L, g, 0.62), P: '#efeeea', I: mix(c.I, g, 0.35), G: mix(GOLD, g, 0.62) };
    m = ['#dcdad4', '#c6c3bb', '#a3a098'];
  }
  if (fog) { c = { H: '#dcdad4', D: '#cfccc5', L: '#e4e3de', P: '#e9e8e4', I: '#a8a59d', G: '#cfccc5' }; m = ['#e0dfd9', '#d2d0ca', '#bdbbb4']; }
  const pale = (s: Stat): boolean => !fog && unsure.includes(s);
  /** Краски вещи и обёртка, по которой тёмная тема её приглушает. */
  const ink = (s: Stat): [Paint, Metal] => (pale(s) ? [PALE, PALE_METAL] : [c, m]);
  const soft = (s: Stat, inner: string): string => (pale(s) && inner ? `<g data-unsure="">${inner}</g>` : inner);
  const none = (s: Stat): boolean => fog || (!pale(s) && (levels[s] === undefined || levels[s] === null));
  const lv = (s: Stat, min = 0): number => Math.max(min, Math.min(10, fog ? 3 : pale(s) ? UNSURE_LEVEL : levels[s] ?? 0));
  const hurt = (s: Stat): boolean => !fog && !pale(s) && wounds.includes(s);
  const arm = lv('arm');
  const belt = 6 + lv('arc') * 0.8;

  const [, plate] = ink('arm');
  const [beltInk, beltMetal] = ink('arc');
  const armour = `<clipPath id="${id}b"><path d="${BODY}"/></clipPath><path d="${BODY}" fill="${c.H}"/><g clip-path="url(#${id}b)">`
    + soft('arm', (arm >= 3 ? `<path d="M70 110H170V208Q120 226 70 208Z" fill="${plate[0]}"/>` : '') + (arm >= 5 ? `<path d="M70 208Q120 226 170 208V224Q120 242 70 224Z" fill="${plate[1]}"/>` : '')
    + (arm >= 7 ? `<path d="M70 222Q120 240 170 222" stroke="${plate[2]}" stroke-width="3" fill="none"/>` : ''))
    + `<path d="M134 100H190V260H120Q146 190 134 100Z" fill="${INK}" opacity="${fog ? 0 : 0.12}"/></g>`;
  const strap = hurt('arc') ? rope(id) : soft('arc', `<g clip-path="url(#${id}b)"><path d="M60 ${n1(229 - belt / 2)}h120v${n1(belt)}H60Z" fill="${beltInk.I}" opacity=".9"/></g>`
    + `<rect x="${n1(120 - belt * 0.8)}" y="${n1(229 - belt * 0.75)}" width="${n1(belt * 1.6)}" height="${n1(belt * 1.5)}" rx="3" fill="${fog ? beltMetal[1] : beltInk.G}"/>${lv('arc') >= 6 ? `<circle cx="120" cy="229" r="3" fill="${beltInk.I}"/>` : ''}`);
  const emblem = fog ? `<text x="120" y="192" text-anchor="middle" font-weight="600" font-size="48" fill="${c.I}">?</text>`
    : `<circle cx="120" cy="175" r="26" fill="${arm < 3 ? c.D : c.P}"/><path d="${EMBLEM[beast]}" stroke="${arm >= 3 ? c.D : c.P}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
  const arms = `<path d="M84 142Q62 160 46 186" stroke="${c.D}" stroke-width="20" stroke-linecap="round" fill="none"/><circle cx="42" cy="190" r="11" fill="${c.H}"/><path d="M156 142Q176 158 182 182" stroke="${c.D}" stroke-width="20" stroke-linecap="round" fill="none"/>`;
  const sec = lv('sec', 1);
  const at = shieldPlace(sec);

  const thing = (s: Stat, inner: (c: Paint, m: Metal) => string): string => part(s, soft(s, inner(...ink(s))));
  return [
    fog ? '' : thing('rel', (p, q) => banner(lv('rel', 1), p, q, hurt('rel'))),
    none('ai') ? '' : thing('ai', (p, q) => lantern(lv('ai'), p, q, hurt('ai'))),
    none('use') ? '' : thing('use', (p, q) => sword(lv('use'), p, q)),
    thing('ui', (p) => cape(lv('ui', 1), p, hurt('ui'))),
    thing('sp', (p, q) => boots(lv('sp'), p, q, hurt('sp'))),
    part('arm', armour), part('arc', strap), none('prt') ? '' : thing('prt', (p, q) => bag(lv('prt'), p, q, hurt('prt'))), part('arm', emblem + (hurt('arm') ? crack('M86 150L92 162L84 174L93 188L87 201', 7, 3) : '')),
    arms,
    fog ? '' : thing('tst', (p, q) => glove(lv('tst'), p, q, hurt('tst'))),
    !fog && (arm >= 4 || lv('stk') > 0) ? thing('stk', (p, q) => pauldrons(lv('stk'), p, q, hurt('stk'))) : '',
    headGroup(beast, c, id, fog ? 0 : 0.1, fog),
    fog ? `<circle cx="186" cy="188" r="11" fill="${c.H}"/>` : thing('sec', (p, q) => shield(at.x, at.y, at.k, sec, p, q, hurt('sec'), id)),
    none('agt') ? '' : thing('agt', (p) => companion(lv('agt'), p, hurt('agt'))),
  ].join('');
}
