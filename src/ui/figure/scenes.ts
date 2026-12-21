import type { Beast, Hue } from '../../core/types.ts';

/** Место, где стоит герой: рисунок зависит от зверя, краски — от цвета героя. Тона лежат в `tokens.css`, угол здесь. */
export const LAND_HUE: Record<Hue, number> = { blue: 264, teal: 200, green: 155, violet: 294, pink: 350, red: 24, orange: 48, yellow: 78 };
export const LAND_VIEW = '0 0 408 700';

const fill = (tone: string, d: string): string => `<path d="${d}" fill="var(--${tone})"/>`;
const disc = (tone: string, x: number, y: number, r: number): string => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--${tone})"/>`;
const pine = (tone: string, x: number, y: number, s: number): string => fill(tone, `M${x} ${y - 90 * s}l${20 * s} ${38 * s}h${-9 * s}l${18 * s} ${32 * s}h${-24 * s}V${y + 60}h${-10 * s}V${y - 20 * s}h${-24 * s}l${18 * s} ${-32 * s}h${-9 * s}Z`);
const near = fill('near', 'M0 652Q204 636 408 652V700H0Z');

/** Верх неба пустой: там имя и путь героя. Солнце, луна и дым — ниже. */
const LANDS: Record<Beast, string> = {
  // Ночной лес
  owl: disc('glow', 318, 334, 44) + disc('sky', 334, 322, 38) + ([[52, 340], [112, 304], [180, 356], [236, 312], [384, 292], [22, 392]] as const).map(([x, y]) => disc('near', x, y, 2.5)).join('')
    + [20, 78, 140, 262, 330, 396].map((x, i) => pine('far', x, 590, 1.5 + (i % 3) * 0.3)).join('') + fill('far', 'M0 540Q200 500 408 548V700H0Z')
    + [-6, 50, 356, 412].map((x, i) => pine('mid', x, 652, 2 + (i % 2) * 0.4)).join('') + fill('mid', 'M0 604Q204 580 408 610V700H0Z'),
  // Луг
  hare: disc('glow', 92, 344, 44) + fill('far', 'M0 500Q110 400 240 470T408 440V700H0Z') + fill('mid', 'M0 580Q150 500 408 560V700H0Z')
    + [24, 66, 340, 384].map((x, i) => fill('near', `M${x} 660q-10 ${-44 - i * 6} -20 -52q18 6 22 34q2 -36 10 -52q4 22 0 52q8 -20 22 -26q-14 16 -20 44Z`)).join(''),
  // Осенняя роща
  fox: disc('glow', 306, 344, 40) + fill('far', 'M0 470Q90 400 190 452T408 420V700H0Z')
    + ([[44, 470, 34], [100, 492, 24], [352, 456, 38], [300, 486, 22]] as const).map(([x, y, r]) => `<path d="M${x} ${y}v76" stroke="var(--mid)" stroke-width="7"/><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.25}" fill="var(--mid)"/>`).join('')
    + fill('mid', 'M0 560Q160 500 408 556V700H0Z'),
  // Горы
  bear: disc('glow', 178, 352, 38) + fill('far', 'M-40 580L92 338L168 460L282 296L450 580V700H-40Z') + fill('glow', 'M92 338L122 386L102 402L84 384L66 404L58 400ZM282 296L322 364L296 382L278 360L256 384L236 365Z')
    + [18, 74, 334, 390].map((x, i) => pine('mid', x, 632, 1.5 + (i % 2) * 0.5)).join('') + fill('mid', 'M0 590Q204 560 408 592V700H0Z'),
  // Чаща
  deer: disc('glow', 204, 384, 78) + ([[14, 13], [70, 9], [340, 9], [394, 13]] as const).map(([x, w]) => `<path d="M${x} 370V640" stroke="var(--far)" stroke-width="${w * 2}"/>`).join('')
    + ([[0, 370, 62], [70, 346, 48], [340, 346, 48], [404, 366, 62]] as const).map(([x, y, r]) => disc('far', x, y, r)).join('') + fill('mid', 'M0 586Q120 540 408 590V700H0Z')
    + ([[36, 600], [372, 604]] as const).map(([x, y]) => fill('mid', `M${x} ${y}q-30 -22 -34 -60q26 10 34 40q2 -40 6 -62q12 26 4 62q12 -24 34 -34q-6 36 -34 54Z`)).join(''),
  // Город. Окна светятся только там, где поверх не ложатся подписи снаряжения.
  raccoon: disc('glow', 336, 356, 36) + fill('far', 'M0 420h52v-44h50v70h44v-96h58v80h46v-54h62v88h40v-60h56V700H0Z') + fill('mid', 'M-6 540L50 486L106 540V700H-6ZM300 556L356 500L414 556V700H300ZM76 500v-34h16v50Z')
    + ([[64, 392], [82, 392], [118, 474], [166, 372], [166, 400], [262, 398], [286, 398]] as const).map(([x, y]) => `<rect x="${x}" y="${y}" width="11" height="15" rx="1.5" fill="var(--lamplight)" opacity=".7"/>`).join('') + fill('mid', 'M0 636H408V700H0Z'),
  // Вулкан
  imp: `<g transform="translate(38 50)">${fill('far', 'M232 300q-34 -20 -14 -46q-30 -10 -8 -32q14 -18 44 -8q30 -10 44 14q22 14 2 34q8 28 -24 28q-12 18 -36 10Z')}${fill('far', 'M-60 620L170 330H250L480 620V700H-60Z')}<path d="M170 330H250L268 356Q250 372 238 356Q232 420 220 362Q206 400 196 354Q176 376 156 350Z" fill="var(--lamplight)" opacity=".55"/></g>`
    + fill('mid', 'M0 560L36 480L66 548L96 520L128 600H290L318 530L346 566L382 480L408 524V700H0Z'),
};
export const land = (beast: Beast): string => LANDS[beast] + near;
