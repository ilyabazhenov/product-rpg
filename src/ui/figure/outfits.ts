import type { Beast, HeroType, Hue } from '../../core/types.ts';
import { headGroup, INK, mix, PAPER, paint } from './paint.ts';

type Outfit = Exclude<HeroType, 'app'>;
const EMBLEM: Record<Outfit, string> = {
  web: 'M120 158a17 17 0 1 0 .1 0M103 175h34M120 158q-12 17 0 34q12 -17 0 -34', ext: 'M105 166h9a6 6 0 1 1 12 0h9v10a6 6 0 1 1 0 12v4h-30Z', bot: 'M104 162h32v20h-18l-8 8v-8h-6Z',
  lib: 'M113 164l-10 11l10 11M127 164l10 11l-10 11', deck: 'M102 162h36v22h-36ZM120 184v8M113 192h14', doc: 'M109 157h15l8 8v28h-23ZM115 173h11M115 181h11',
};
const M1 = '#d9d7d0', M2 = '#b4b1a8', M3 = '#85827a', WOOD = '#8a5a34', DARK = '#6b4326';

/** Герой не-приложения: снаряжение по типу продукта, без уровней — проверок для этих типов пока нет. */
export function outfit(type: Outfit, beast: Beast, hue: Hue, id: string): string {
  const c = paint(hue);
  const { H, D, L, P, I, G } = c;
  const robe = type === 'bot' || type === 'doc';
  const o: string[] = [];
  const is = (...t: Outfit[]): boolean => t.includes(type);

  if (is('web', 'ext', 'deck')) {
    const y = type === 'web' ? 256 : type === 'ext' ? 222 : 214;
    const hem = `52 ${y}Q76 ${y + 12} 120 ${y + 4}Q164 ${y + 12} 188 ${y}`;
    o.push(`<path d="M92 122Q62 150 ${hem}Q178 150 148 122Z" fill="${D}"/>`);
    if (type === 'deck') o.push(`<path d="M${hem}" fill="none" stroke="${G}" stroke-width="5" stroke-linecap="round"/>`);
  }
  const boot = type === 'lib' ? DARK : type === 'ext' ? WOOD : type === 'deck' ? H : I;
  for (const s of [-1, 1]) {
    const x = 120 + s * 20;
    o.push(`<rect x="${x - 11}" y="222" width="22" height="46" fill="${type === 'web' ? M3 : D}"/><path d="M${x - 13} 250h26v24${s > 0 ? 'q14 2 16 14h-42Z' : 'v14h-42q2 -12 16 -14Z'}" fill="${boot}"/><rect x="${x - 13}" y="250" width="26" height="6" fill="${is('deck', 'web') ? G : M2}"/>`);
  }
  const body = robe ? 'M84 134Q120 112 156 134Q170 200 180 268Q120 288 60 268Q70 200 84 134Z' : 'M82 136Q120 112 158 136Q166 184 154 232Q120 244 86 232Q74 184 82 136Z';
  const inside: Record<Outfit, string> = {
    web: `<path d="M70 110H170V208Q120 226 70 208Z" fill="${M1}"/><path d="M96 110H144V240H96Z" fill="${H}"/>`,
    ext: `<path d="M70 190H170V250H70Z" fill="${D}"/><path d="M84 124L168 236" stroke="${DARK}" stroke-width="11"/>`,
    bot: `<path d="M104 110L120 300L136 110Z" fill="${D}"/><path d="M50 262Q120 286 190 262V250Q120 274 50 250Z" fill="${G}"/>${([[84, 206], [158, 194], [150, 232], [92, 236]] as const).map(([x, y]) => `<path d="M${x} ${y}l2.4 5l5.4 .6l-4 3.8l1 5.4l-4.8 -2.6l-4.8 2.6l1 -5.4l-4 -3.8l5.4 -.6Z" fill="${G}"/>`).join('')}`,
    doc: `<path d="M100 110L112 300H50V110Z" fill="${H}"/><path d="M140 110L128 300H190V110Z" fill="${H}"/><path d="M100 110L112 300M140 110L128 300" stroke="${G}" stroke-width="4"/>`,
    lib: `<path d="M88 150H152V250H88Z" fill="${WOOD}"/><path d="M88 150H152" stroke="${DARK}" stroke-width="5"/><path d="M100 206h40v22h-40Z" fill="${DARK}"/>`,
    deck: [78, 102, 126, 150].map((x) => `<path d="M${x} 110h12v140h-12Z" fill="${L}"/>`).join(''),
  };
  o.push(`<clipPath id="${id}b"><path d="${body}"/></clipPath><path d="${body}" fill="${type === 'doc' ? mix(H, PAPER, 0.78) : H}"/><g clip-path="url(#${id}b)">${inside[type]}<path d="M134 100H210V290H120Q146 190 134 100Z" fill="${INK}" opacity="0.12"/></g>`);
  if (type !== 'lib') o.push(`<path d="${robe ? 'M72 218Q120 234 168 218V228Q120 244 72 228Z' : 'M82 224Q120 236 157 224V233Q120 245 84 233Z'}" fill="${type === 'bot' ? DARK : I}"/><rect x="112" y="222" width="16" height="15" rx="3" fill="${G}"/>`);
  const y = type === 'lib' ? 178 : 175;
  o.push(`<circle cx="120" cy="${y}" r="${type === 'lib' ? 21 : 24}" fill="${P}"/><path d="${EMBLEM[type]}" transform="translate(120 ${y}) scale(${type === 'lib' ? 0.8 : 0.92}) translate(-120 -175)" stroke="${H}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`);

  const pole = (top: number): string => `<path d="M38 ${top}V286" stroke="${type === 'web' ? M3 : DARK}" stroke-width="6" stroke-linecap="round"/>`;
  const left: Record<Outfit, string> = {
    web: `${pole(20)}<path d="M38 20H10" stroke="${M3}" stroke-width="5" stroke-linecap="round"/><path d="M10 20v10" stroke="${M3}" stroke-width="3"/><path d="M-6 36Q10 22 26 36Z" fill="${I}"/><rect x="-4" y="36" width="28" height="32" fill="#f6c766"/><path d="M10 42q9 10 0 20q-9 -10 0 -20Z" fill="${G}"/><path d="M-4 36v32M24 36v32M10 36v6" stroke="${I}" stroke-width="3"/><rect x="-7" y="66" width="34" height="7" rx="2" fill="${I}"/>`,
    bot: `${pole(30)}<path d="M24 34Q18 8 38 -2Q58 8 52 34" fill="none" stroke="${DARK}" stroke-width="5" stroke-linecap="round"/><path d="M38 -8L50 12L38 34L26 12Z" fill="${L}"/><path d="M38 -8L50 12L38 34Z" fill="${H}"/>`,
    lib: `${pole(70)}<path d="M8 44h46q14 0 18 12v10H8Z" fill="${M2}"/><path d="M8 44h16v22H8Z" fill="${M3}"/><rect x="31" y="40" width="14" height="32" rx="2" fill="${DARK}"/>`,
    ext: `${pole(44)}<path d="M38 44q-2 -14 10 -18" fill="none" stroke="${DARK}" stroke-width="6" stroke-linecap="round"/><path d="M36 66q-16 -2 -20 -16q14 -2 20 10Z" fill="${H}"/>`,
    doc: `${pole(30)}<circle cx="38" cy="20" r="15" fill="${G}"/><circle cx="38" cy="20" r="8" fill="${P}"/>`,
    deck: '',
  };
  o.push(left[type]);
  const sleeve = robe ? 24 : 20;
  if (type !== 'deck') o.push(`<path d="M84 142Q62 160 46 186" stroke="${D}" stroke-width="${sleeve}" stroke-linecap="round" fill="none"/><circle cx="42" cy="190" r="11" fill="${H}"/>`);
  o.push(`<path d="M156 142Q176 158 182 182" stroke="${D}" stroke-width="${sleeve}" stroke-linecap="round" fill="none"/>`);
  if (type === 'web') o.push([84, 156].map((x) => `<path d="M${x - 20} 146A20 20 0 0 1 ${x + 20} 146Q${x} 156 ${x - 20} 146Z" fill="${x > 120 ? M2 : M1}" stroke="${M3}" stroke-width="2"/>`).join(''));
  if (type === 'ext') o.push(`<path d="M82 136Q120 162 158 136Q152 118 120 116Q88 118 82 136Z" fill="${D}"/>`);

  o.push(headGroup(beast, c, id, 0.1));
  if (type === 'doc') o.push(`<g fill="none" stroke="${G}" stroke-width="3.5"><circle cx="98" cy="74" r="19"/><circle cx="142" cy="74" r="19"/><path d="M117 71q3 -3 6 0"/></g>`);

  const right: Record<Outfit, string> = {
    web: `<g transform="translate(188 196)"><path d="M-36 -44H36V44H-36Z" fill="${M2}" stroke="${M3}" stroke-width="3.5" stroke-linejoin="round"/><path d="M-26 -34H26V34H-26Z" fill="${H}"/><circle cy="-8" r="10" fill="${G}"/><path d="M-5 -4h10l4 24h-18Z" fill="${G}"/></g>`,
    ext: `<g transform="translate(192 186) rotate(-28)"><rect x="-30" y="-9" width="26" height="18" rx="2" fill="${DARK}"/><rect x="-6" y="-12" width="30" height="24" rx="2" fill="${WOOD}"/><rect x="22" y="-15" width="16" height="30" rx="3" fill="${G}"/><path d="M-6 -12v24" stroke="${G}" stroke-width="4"/></g><circle cx="184" cy="188" r="11" fill="${H}"/>`,
    bot: `<g transform="translate(192 188) rotate(8)"><path d="M-26 -34H26V34H-26Z" fill="${D}" stroke="${G}" stroke-width="3.5" stroke-linejoin="round"/><path d="M26 -30h6v60h-6" fill="${P}"/><path d="M0 -14l4 9l10 1l-7 7l2 10l-9 -5l-9 5l2 -10l-7 -7l10 -1Z" fill="${G}"/></g>`,
    lib: `<g transform="translate(190 190)"><path d="M-8 -40H8L10 -28L20 -24L30 -31L40 -20L31 -10L34 -2V6L40 16L30 28L19 22L9 27L8 38H-8L-9 27L-19 22L-30 28L-40 16L-33 6V-2L-40 -18L-30 -30L-19 -24L-9 -28Z" fill="${M2}" stroke="${M3}" stroke-width="3" stroke-linejoin="round"/><circle r="12" cy="-1" fill="${P}" stroke="${M3}" stroke-width="3"/></g><circle cx="172" cy="178" r="11" fill="${H}"/>`,
    deck: `<g transform="translate(138 200) rotate(-32)"><path d="M-78 -7H-20V7H-78Z" fill="${DARK}"/><path d="M-96 -11H-76V11H-96Z" fill="${I}"/><path d="M-30 0Q-22 -34 16 -34Q54 -30 54 0Q54 30 16 34Q-22 34 -30 0Z" fill="${WOOD}"/><path d="M-30 0Q-22 34 16 34Q54 30 54 0Z" fill="${INK}" opacity=".12"/><circle cx="10" r="11" fill="${I}"/><path d="M-90 -4H40M-90 0H40M-90 4H40" stroke="${P}" stroke-width="1.3"/><path d="M40 -10V10" stroke="${I}" stroke-width="4"/></g><path d="M84 142Q52 168 66 222" stroke="${D}" stroke-width="20" stroke-linecap="round" fill="none"/><circle cx="72" cy="232" r="11" fill="${H}"/><circle cx="168" cy="188" r="11" fill="${H}"/>`,
    doc: `<g transform="translate(192 190) rotate(6)"><path d="M0 -24Q-18 -34 -38 -26V24Q-18 16 0 26Q18 16 38 24V-26Q18 -34 0 -24Z" fill="${P}" stroke="${DARK}" stroke-width="4" stroke-linejoin="round"/><path d="M0 -24V26M-28 -14q10 -3 20 1M-28 -2q10 -3 20 1M-28 10q10 -3 20 1M8 -13q10 -4 20 -1M8 -1q10 -4 20 -1M8 11q10 -4 20 -1" stroke="${M3}" stroke-width="2.5" fill="none"/></g>`,
  };
  o.push(right[type]);
  return o.join('');
}
