import type { Stat } from '../../src/core/types.ts';
import { BOX, CRACKS } from '../look.ts';
import type { Play } from '../text/ru.play.ts';
import { calm, one } from './dom.ts';

/** Лупа первого экрана: под ней видно второго героя, с трещинами. */
export function lens(t: Play['hero']): void {
  const stage = document.querySelector<HTMLElement>('[data-lens]');
  if (!stage) return;
  const fig = one(stage, '.stage-fig');
  const glass = one(stage, '.glass');
  const said = one(stage, '[data-lens-said]');
  const count = one(stage, '[data-lens-count]');
  const buttons = new Map([...stage.querySelectorAll<HTMLButtonElement>('[data-find]')].map((b) => [b.dataset.find as Stat, b]));
  const found = new Set<Stat>(['sec']);
  let now: Stat | null = 'sec';

  const put = (x: number, y: number): void => {
    fig.style.setProperty('--x', `${((x - BOX.x) / BOX.w * 100).toFixed(2)}%`);
    fig.style.setProperty('--y', `${((y - BOX.y) / BOX.h * 100).toFixed(2)}%`);
    let near: Stat | null = null;
    let best = 30;
    for (const [stat, at] of Object.entries(CRACKS) as [Stat, [number, number]][]) {
      const d = Math.hypot(at[0] - x, at[1] - y);
      if (d < best) { best = d; near = stat; }
    }
    if (near && near !== now) say(near);
    if (near) now = near;
  };
  const say = (stat: Stat): void => {
    const f = t.finds.find((i) => i.stat === stat)!;
    found.add(stat);
    said.replaceChildren(Object.assign(document.createElement('b'), { textContent: f.name }), f.text);
    for (const [s, b] of buttons) { b.setAttribute('aria-pressed', String(s === stat)); b.classList.toggle('is-found', found.has(s)); }
    if (found.size === t.finds.length) one(count.parentElement!, '.hints').hidden = true;
    count.textContent = found.size === t.finds.length ? t.all : t.found(found.size, t.finds.length);
  };
  const at = (e: PointerEvent, lift = 0): [number, number] => {
    const r = fig.getBoundingClientRect();
    const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
    return [clamp((e.clientX - r.left) / r.width * BOX.w + BOX.x, -30, 268), clamp((e.clientY - r.top - lift) / r.height * BOX.h + BOX.y, -30, 280)];
  };
  const jump = (): void => { if (calm()) return; fig.classList.add('is-gliding'); setTimeout(() => fig.classList.remove('is-gliding'), 450); };

  for (const [stat, b] of buttons) b.addEventListener('click', () => { jump(); put(...CRACKS[stat]!); now = stat; say(stat); });
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = fig.getBoundingClientRect();
    if (e.clientX < r.left - 30 || e.clientX > r.right + 30 || e.clientY > r.bottom) return;
    fig.classList.remove('is-gliding');
    put(...at(e));
  }, { passive: true });

  let held = false;
  glass.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; held = true; glass.setPointerCapture(e.pointerId); });
  glass.addEventListener('pointermove', (e) => { if (held) put(...at(e, 24)); });
  for (const end of ['pointerup', 'pointercancel']) glass.addEventListener(end, () => { held = false; });
  fig.addEventListener('click', (e) => { if (e.target !== glass && matchMedia('(hover: none)').matches) { jump(); put(...at(e as PointerEvent)); } });
}
