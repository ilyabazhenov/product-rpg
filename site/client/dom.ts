import { draw, VIEW, type Look } from '../look.ts';

export function one<T extends Element = HTMLElement>(root: ParentNode, sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Нет элемента ${sel}`);
  return el;
}

type Props = Record<string, string | boolean | ((e: Event) => void)>;
/** Узел с текстом: чужой текст попадает только в textContent. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'function') node.addEventListener(k, v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false) node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Рисунок собран только из наших чисел и постоянных. */
export function redraw(svg: SVGElement, look: Look, id: string): void { svg.innerHTML = draw(look, id); }
export const svgText = (look: Look, id: string, w: number, h: number, hole: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEW}" width="${w}" height="${h}">${draw(look, id).replaceAll('var(--figure-bg)', hole)}</svg>`;

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
