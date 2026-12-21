import type { Play } from '../text/ru.play.ts';
import { calm, el, one } from './dom.ts';

/** Куда вонзаются пропущенные стрелы: доли ширины и высоты рисунка. */
const HITS: [number, number][] = [[0.43, 0.53], [0.5, 0.68], [0.39, 0.62], [0.55, 0.58], [0.46, 0.76]];

/** Учебный бой: ставка, двенадцать ударов, итог. */
export function trial(t: Play['trial']): void {
  const box = document.querySelector<HTMLElement>('[data-trial]');
  if (!box) return;
  const go = one<HTMLButtonElement>(box, '[data-strike]');
  const hint = one(box, '[data-trial-hint]');
  const end = one(box, '[data-trial-end]');
  const arena = one(box, '[data-arena]');
  const arrows = one(box, '.arrows');
  const log = one(box, '.trial-log');
  const rows = [...log.querySelectorAll('li')];
  const bets = [...box.querySelectorAll<HTMLInputElement>('input[name=bet]')];
  const blocked = t.strikes.filter((s) => s.by !== null).length;
  let timer = 0;
  let at = -1;
  let bet: number | null = null;

  const reset = (): void => {
    clearTimeout(timer);
    at = -1;
    rows.forEach((r) => { r.className = 'is-hidden'; });
    arrows.replaceChildren();
    end.hidden = true;
  };
  const hit = (i: number): void => {
    const ok = t.strikes[i]!.by !== null;
    rows[i]!.className = ok ? 'is-blocked' : 'is-missed';
    const n = t.strikes.slice(0, i).filter((s) => s.by === null).length;
    const [x, y] = ok ? [0.74, 0.7] : HITS[n % HITS.length]!;
    const arrow = el('i', { class: ok ? 'a-block' : 'a-stick' });
    arrow.style.left = `${x * 100}%`;
    arrow.style.top = `${y * 100}%`;
    arrow.style.setProperty('--turn', `${(i * 37) % 24 - 12}deg`);
    arrows.append(arrow);
    if (ok) arrow.addEventListener('animationend', () => arrow.remove());
    arena.classList.remove('is-hit');
    if (!ok) { void arena.offsetWidth; arena.classList.add('is-hit'); }
  };
  const finish = (): void => {
    clearTimeout(timer);
    at = t.strikes.length;
    const b = bet ?? 0;
    end.replaceChildren(el('p', { class: 'trial-score' }, t.result(blocked, t.strikes.length)), el('p', {}, b === blocked ? t.exact : b > blocked ? t.over(b) : t.under(b)));
    end.hidden = false;
    end.focus({ preventScroll: true });
    go.textContent = t.again;
    go.disabled = false;
    bets.forEach((i) => { i.disabled = false; });
  };
  const next = (): void => {
    at += 1;
    if (at >= t.strikes.length) { finish(); return; }
    hit(at);
    timer = window.setTimeout(next, 620);
  };

  reset();
  bets.forEach((i) => i.addEventListener('change', () => { bet = Number(i.value); go.disabled = false; hint.textContent = ''; }));
  if (bets.some((i) => i.checked)) bets.forEach((i) => { i.checked = false; });
  go.addEventListener('click', () => {
    if (at >= 0 && at < t.strikes.length) { // бой идёт: сразу к итогу
      clearTimeout(timer);
      for (let i = at + 1; i < t.strikes.length; i += 1) hit(i);
      finish();
      return;
    }
    reset();
    log.classList.add('is-open');
    bets.forEach((i) => { i.disabled = true; });
    if (calm()) { t.strikes.forEach((_, i) => hit(i)); finish(); return; }
    go.textContent = t.skip;
    next();
  });
}
