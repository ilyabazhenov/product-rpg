import type { Beast, Hue } from '../../core/types.ts';

/** Свой цвет, тень и свет. Подобраны по одному: примесь чёрного и белого делала жёлтый болотным, а синий серым. */
const PAINTS: Record<Hue, readonly [string, string, string]> = {
  blue: ['#407aea', '#044d9c', '#b9d2ff'], violet: ['#8255df', '#482f97', '#d3c8fe'], pink: ['#d94393', '#8e2268', '#febad7'], red: ['#de463c', '#941f29', '#febfb6'],
  orange: ['#e26b1b', '#9d3f13', '#fcc3a6'], yellow: ['#c79101', '#95580b', '#e6cea2'], green: ['#369e4e', '#266521', '#b4deb8'], teal: ['#04999c', '#05625f', '#aedbdc'],
};
export const HUE = Object.fromEntries(Object.entries(PAINTS).map(([hue, [own]]) => [hue, own])) as Record<Hue, string>;
export const INK = '#1b1c1e';
export const PAPER = '#fdfdfc';
export const GOLD = '#e3962c';

const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const mix = (a: string, b: string, k: number): string => { const y = rgb(b); return `#${rgb(a).map((x, i) => Math.round(x * (1 - k) + y[i]! * k).toString(16).padStart(2, '0')).join('')}`; };

/** Краски одного рисунка: цвет, тень, свет, бумага, чернила, золото. */
export interface Paint { H: string; D: string; L: string; P: string; I: string; G: string }
export const paint = (hue: Hue): Paint => { const [H, D, L] = PAINTS[hue]; return { H, D, L, P: PAPER, I: INK, G: GOLD }; };

/** Голова зверя: контур, рисунок внутри контура и то, что торчит сзади (рога). */
export function head(kind: Beast, c: Paint, asleep = false): { base: string; top: string; back: string } {
  const { H: _h, D, L, P, I, G } = c;
  const eyes = (x: number, y: number, r = 5.5, col = I): string => [120 - x, 120 + x].map((cx) => (asleep
    ? `<path d="M${cx - 7} ${y}q7 6 14 0" fill="none" stroke="${I}" stroke-width="3" stroke-linecap="round"/>`
    : `<circle cx="${cx}" cy="${y}" r="${r}" fill="${col}"/><circle cx="${(cx - r * 0.3).toFixed(1)}" cy="${(y - r * 0.35).toFixed(1)}" r="${(r * 0.3).toFixed(1)}" fill="${P}"/>`)).join('');
  const dark = (d: string): string => `<path d="${d}" fill="${I}"/>`;
  switch (kind) {
    case 'owl': return {
      base: 'M72 44Q70 26 78 14Q92 26 106 30Q120 27 134 30Q148 26 162 14Q170 26 168 44Q174 62 170 82Q162 124 120 126Q78 124 70 82Q66 62 72 44Z', back: '',
      top: `<path d="M78 14Q92 26 106 30L120 60L134 30Q148 26 162 14Q164 34 142 46L120 66L98 46Q76 34 78 14Z" fill="${D}"/><circle cx="98" cy="74" r="23" fill="${P}"/><circle cx="142" cy="74" r="23" fill="${P}"/><path d="M110 84L130 84L120 102Z" fill="${G}"/>${asleep ? eyes(22, 76) : eyes(20, 74, 11)}`,
    };
    case 'hare': return {
      base: 'M92 50Q74 14 84 -22Q102 -18 108 46Q120 42 132 46Q138 -18 156 -22Q166 14 148 50Q170 66 166 92Q158 126 120 126Q82 126 74 92Q70 66 92 50Z', back: '',
      top: `<path d="M92 -8Q102 8 102 40Q92 30 88 14Q87 2 92 -8ZM148 -8Q138 8 138 40Q148 30 152 14Q153 2 148 -8Z" fill="${L}"/><path d="M120 92Q98 92 94 108Q100 126 120 126Q140 126 146 108Q142 92 120 92Z" fill="${P}"/>${dark('M113 93h14l-7 8Z')}<path d="M120 101v8" stroke="${I}" stroke-width="2.5" stroke-linecap="round"/>${eyes(26, 80)}`,
    };
    case 'fox': return {
      base: 'M70 72L72 12L102 44Q120 38 138 44L168 12L170 72Q164 98 120 128Q76 98 70 72Z', back: '',
      top: `<path d="M79 30L81 54L95 46ZM161 30L159 54L145 46Z" fill="${D}"/><path d="M70 72Q92 74 110 106L120 128Q76 98 70 72ZM170 72Q148 74 130 106L120 128Q164 98 170 72Z" fill="${P}"/><circle cx="120" cy="121" r="8" fill="${I}"/>${eyes(22, 76)}`,
    };
    case 'bear': return {
      base: 'M78 50A18 18 0 1 1 100 32Q120 24 140 32A18 18 0 1 1 162 50Q176 70 168 96Q156 126 120 126Q84 126 72 96Q64 70 78 50Z', back: '',
      top: `<circle cx="84" cy="36" r="8" fill="${D}"/><circle cx="156" cy="36" r="8" fill="${D}"/><path d="M120 80Q94 82 94 104Q98 124 120 124Q142 124 146 104Q146 82 120 80Z" fill="${L}"/>${dark('M110 88h20q0 12 -10 13q-10 -1 -10 -13Z')}<path d="M120 101v8" stroke="${I}" stroke-width="2.5" stroke-linecap="round"/>${eyes(27, 72)}`,
    };
    case 'deer': return {
      base: 'M84 50L58 40Q62 64 82 68Q84 100 104 120Q120 132 136 120Q156 100 158 68Q178 64 182 40L156 50Q138 36 120 36Q102 36 84 50Z',
      top: `<path d="M66 46Q70 58 82 62M174 46Q170 58 158 62" stroke="${L}" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M120 36L112 62L120 92L128 62Z" fill="${L}"/><path d="M104 104Q120 96 136 104Q136 124 120 126Q104 124 104 104Z" fill="${P}"/>${dark('M111 104h18q-1 10 -9 11q-8 -1 -9 -11Z')}${eyes(25, 80)}`,
      back: `<path d="M102 40Q92 14 98 -14M96 14Q80 6 76 -10M97 0Q108 -8 110 -22M138 40Q148 14 142 -14M144 14Q160 6 164 -10M143 0Q132 -8 130 -22" stroke="${G}" stroke-width="6" fill="none" stroke-linecap="round"/>`,
    };
    case 'raccoon': return {
      base: 'M74 56Q66 26 80 18Q98 22 104 38Q120 34 136 38Q142 22 160 18Q174 26 166 56Q176 76 166 94L120 128L74 94Q64 76 74 56Z', back: '',
      top: `<path d="M78 30Q88 32 92 42L80 50Q75 40 78 30ZM162 30Q152 32 148 42L160 50Q165 40 162 30Z" fill="${D}"/>${dark('M69 76Q88 58 112 72L104 94Q84 100 72 92ZM171 76Q152 58 128 72L136 94Q156 100 168 92Z')}<path d="M112 72L120 66L128 72L136 94L120 128L104 94Z" fill="${P}"/>${dark('M111 106h18q-1 10 -9 12q-8 -2 -9 -12Z')}${asleep ? '' : eyes(27, 80, 5, G)}`,
    };
    case 'imp': return {
      base: 'M78 60L48 52Q54 78 76 84Q84 124 120 126Q156 124 164 84Q186 78 192 52L162 60Q148 36 120 36Q92 36 78 60Z',
      top: `${dark('M97 101Q120 118 143 101Q138 116 120 117Q102 116 97 101Z')}<path d="M103 106l6 3l-1 6ZM137 106l-6 3l1 6Z" fill="${P}"/>${eyes(22, 80, 7)}`,
      back: `<path d="M94 46Q70 34 74 2Q84 22 106 38ZM146 46Q170 34 166 2Q156 22 134 38Z" fill="${G}"/>`,
    };
  }
}

export function headGroup(kind: Beast, c: Paint, id: string, shade: number, asleep = false): string {
  const h = head(kind, c, asleep);
  return `${h.back}<clipPath id="${id}h"><path d="${h.base}"/></clipPath><path d="${h.base}" fill="${c.H}"/><g clip-path="url(#${id}h)">${h.top}<path d="M130 -30H200V140H122Q152 60 130 -30Z" fill="${INK}" opacity="${shade}"/></g>`;
}
