import type { Play } from '../text/ru.play.ts';
import { builder } from './builder.ts';
import { copyText, one } from './dom.ts';
import { gear } from './gear.ts';
import { inspect } from './inspect.ts';
import { lens } from './lens.ts';
import { trial } from './trial.ts';

/** Зачёркивание случается, когда строку видно; без скриптов всё зачёркнуто сразу. */
function cuts(): void {
  const items = document.querySelectorAll('[data-cut]');
  if (items.length === 0 || !('IntersectionObserver' in window)) return;
  const seen = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { e.target.classList.remove('is-waiting'); seen.unobserve(e.target); } }), { rootMargin: '0px 0px -22% 0px' });
  items.forEach((i) => { if (i.getBoundingClientRect().top > innerHeight * 0.78) { i.classList.add('is-waiting'); seen.observe(i); } });
}

/** Пруф в подвале следит за указателем. */
function eyes(): void {
  const box = document.querySelector<HTMLElement>('[data-eyes]');
  if (!box || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  addEventListener('pointermove', (e) => {
    const r = box.getBoundingClientRect();
    if (r.top > innerHeight || r.bottom < 0) return;
    const tilt = Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / innerWidth * 2));
    box.style.setProperty('--tilt', `${(tilt * 7).toFixed(1)}deg`);
  }, { passive: true });
}

function copies(play: Play): void {
  document.querySelectorAll<HTMLElement>('[data-copy-box]').forEach((box) => {
    const button = one<HTMLButtonElement>(box, '[data-copy]');
    button.addEventListener('click', () => { void copyText(one(box, 'p').textContent ?? '').then((ok) => { button.textContent = ok ? play.build.copied : play.build.copyFail; }); });
  });
}

export function start(play: Play, lang: string): void {
  cuts();
  lens(play.hero);
  gear(play.gear);
  trial(play.trial);
  builder(play.build);
  inspect(play.self, lang);
  copies(play);
  eyes();
}
