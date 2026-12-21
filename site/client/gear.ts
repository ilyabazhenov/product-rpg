import type { Stat } from '../../src/core/types.ts';
import { GEAR } from '../look.ts';
import type { Play } from '../text/ru.play.ts';
import { one, redraw } from './dom.ts';

/** Десять частей снаряжения: выбрали часть — она видна, потянули уровень — она растёт. */
export function gear(t: Play['gear']): void {
  const box = document.querySelector<HTMLElement>('[data-gear]');
  if (!box) return;
  const svg = one<SVGElement>(box, '[data-gear-fig] svg');
  const range = one<HTMLInputElement>(box, '#gear-level');
  const label = one(box, '[data-gear-label]');
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('[data-stat]')];
  let levels = { ...GEAR.levels };
  let stat: Stat = t.items[0]!.stat;
  /** До первого выбора герой виден целиком. */
  let picked = false;

  const show = (): void => {
    const name = t.items.find((i) => i.stat === stat)!.name;
    const level = levels[stat] ?? 1;
    redraw(svg, { ...GEAR, levels }, 'gr');
    svg.querySelectorAll('[data-part]').forEach((p) => p.classList.toggle('is-off', picked && p.getAttribute('data-part') !== stat));
    label.textContent = t.level(name, level);
    range.value = String(level);
    range.setAttribute('aria-valuetext', t.level(name, level));
    buttons.forEach((b) => b.setAttribute('aria-expanded', String(b.dataset.stat === stat)));
  };
  range.addEventListener('input', () => { levels = { ...levels, [stat]: Number(range.value) }; picked = true; show(); });
  buttons.forEach((b) => b.addEventListener('click', () => { stat = b.dataset.stat as Stat; picked = true; show(); }));
  show();
}
