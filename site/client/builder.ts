import { HUES, type Beast, type Hue } from '../../src/core/types.ts';
import { HUE } from '../../src/ui/figure/paint.ts';
import { floor, wall } from '../look.ts';
import type { Play } from '../text/ru.play.ts';
import { picture } from './card.ts';
import { copyText, el, one, redraw } from './dom.ts';
import { cleanName, decode, encode, firstFix, lookOf, NAME_MAX, type Hero, type Reply } from './share.ts';

const REPLIES: Reply[] = ['proof', 'word', 'no', 'unknown'];

/** Вопросы и герой, который меняется от ответов. */
export function builder(t: Play['build']): void {
  const box = document.querySelector<HTMLElement>('[data-build]');
  if (!box) return;
  const panel = one(box, '[data-build-panel]');
  const svg = one<SVGElement>(box, '[data-build-fig] svg');
  const stats = t.asks.map((a) => a.stat);
  const wounds = t.asks.map((a) => a.wound);
  let hero: Hero = { beast: 'raccoon', hue: 'blue', name: '', replies: [] };
  let remark: Reply | 'wound' | null = null;

  const paint = (): void => {
    redraw(svg, lookOf(hero, stats, wounds), 'bl');
    box.style.setProperty('--wall', wall(hero.hue));
    box.style.setProperty('--floor', floor(hero.hue));
  };
  /** Меняем содержимое и ставим фокус на начало нового шага, иначе с клавиатуры его теряют. */
  const show = (focus: HTMLElement | null, ...nodes: Node[]): void => { panel.replaceChildren(...nodes); paint(); focus?.focus({ preventScroll: true }); };
  const button = (text: string, cls: string, click: () => void): HTMLButtonElement => el('button', { type: 'button', class: cls, click }, text);

  const pick = <T extends string>(title: string, name: string, all: readonly T[], words: Record<T, string>, now: T, set: (v: T) => void, dot?: (v: T) => string): HTMLElement => el('fieldset', { class: `pick pick-${name}` }, el('legend', {}, title), el('div', {}, ...all.map((v) => {
    const input = el('input', { type: 'radio', name, value: v, checked: v === now, change: () => { set(v); paint(); } });
    const span = el('span', {}, words[v]);
    if (dot) span.style.setProperty('--dot', dot(v));
    return el('label', {}, input, span);
  })));

  const intro = (focus = false): void => {
    const name = el('input', { id: 'hero-name', type: 'text', maxlength: String(NAME_MAX), autocomplete: 'off', placeholder: t.nameHint, value: hero.name, input: (e) => { hero.name = (e.target as HTMLInputElement).value; } });
    const lead = el('p', { class: 'lead', tabindex: '-1' }, t.intro);
    show(focus ? lead : null, lead,
      el('label', { class: 'field', for: 'hero-name' }, t.name, name),
      pick<Beast>(t.beast, 'beast', Object.keys(t.beasts) as Beast[], t.beasts, hero.beast, (v) => { hero.beast = v; }),
      pick<Hue>(t.color, 'hue', HUES, t.hues, hero.hue, (v) => { hero.hue = v; }, (v) => HUE[v]),
      button(t.start, 'btn', () => ask(true)));
  };

  const ask = (focus: boolean): void => {
    const i = hero.replies.length;
    if (i >= t.asks.length) { done(false); return; }
    const a = t.asks[i]!;
    const title = el('h3', { class: 'ask-q', tabindex: '-1' }, a.q);
    show(focus ? title : null,
      el('p', { class: 'ask-step' }, el('span', {}, t.step(i + 1, t.asks.length)), ...(remark ? [el('span', { class: `ask-said is-${remark}` }, t.remarks[remark])] : [])),
      el('div', { class: 'pips', 'aria-hidden': 'true' }, ...t.asks.map((_, n) => el('i', { class: n < i ? `p-${hero.replies[n] === 'no' && wounds[n] ? 'wound' : hero.replies[n]!}` : n === i ? 'is-now' : '' }))),
      title, el('p', { class: 'ask-hint' }, a.hint),
      el('div', { class: 'ask-options' }, ...REPLIES.map((r) => button(t.options[r], 'opt', () => { hero.replies = [...hero.replies, r]; remark = r === 'no' && a.wound ? 'wound' : r; ask(true); }))),
      button(t.back, 'quiet', () => { if (i === 0) { intro(true); return; } hero.replies = hero.replies.slice(0, -1); remark = null; ask(true); }));
  };

  const done = (foreign: boolean): void => {
    const n = hero.replies.filter((r) => r === 'proof').length;
    const fix = firstFix(hero.replies, wounds);
    const title = el('h3', { class: 'done-score', tabindex: '-1' }, t.result(n, hero.replies.length));
    const tally = (['word', 'no', 'unknown'] as const).map((r) => [r, hero.replies.filter((x) => x === r).length] as const).filter(([, c]) => c > 0).map(([r, c]) => `${t.tally[r]}: ${c}`).join(', ');
    const restart = (): void => {
      if (location.hash.startsWith('#h=')) history.replaceState(null, '', location.pathname + location.search);
      hero = { ...hero, name: foreign ? '' : hero.name, replies: [] };
      remark = null;
      intro(true);
    };
    const after = (b: HTMLButtonElement, ok: boolean, bad: string): void => { b.textContent = ok ? t.copied : bad; };
    const nodes: Node[] = [
      el('p', { class: 'ask-step' }, foreign ? t.shared : t.yours),
      ...(cleanName(hero.name) ? [el('p', { class: 'done-name' }, cleanName(hero.name))] : []),
      title, ...(tally ? [el('p', { class: 'ask-hint' }, tally)] : []),
    ];
    if (foreign) { show(title, ...nodes, el('p', { class: 'ask-hint' }, t.trust), button(t.buildOwn, 'btn', restart)); return; }
    if (fix === null) nodes.push(el('p', { class: 'lead' }, t.perfect));
    else {
      const a = t.asks[fix]!;
      const copy = button(t.copy, 'btn', () => { void copyText(a.task).then((ok) => after(copy, ok, t.copyFail)); });
      nodes.push(el('div', { class: 'done-fix' }, el('p', { class: 'note' }, t.first), el('p', { class: 'done-do' }, a.fix), el('details', {}, el('summary', {}, t.task), el('p', {}, a.task)), copy));
    }
    const url = location.href.split('#')[0]! + encode(hero);
    /** Не скопировалось — показываем ссылку в поле, чтобы её можно было выделить. */
    const link = button(t.share, 'quiet', () => { void copyText(url).then((ok) => { after(link, ok, t.copyFail); if (!ok && !link.nextElementSibling?.matches('input')) { const box = el('input', { type: 'text', readonly: true, class: 'done-url', value: url, 'aria-label': t.share }); link.after(box); box.select(); } }); });
    const image = button(t.image, 'quiet', () => { void picture(hero, stats, t.result(n, hero.replies.length), wounds).then((ok) => { if (!ok) image.textContent = t.imageFail; }); });
    nodes.push(el('p', {}, `${t.app} `, el('a', { href: box.dataset.run! }, box.dataset.runText!)));
    show(title, ...nodes, el('div', { class: 'done-share' }, link, image, button(t.edit, 'quiet', () => { hero.replies = hero.replies.slice(0, -1); remark = null; ask(true); }), button(t.again, 'quiet', restart)), el('p', { class: 'note' }, `${t.rough} ${t.linkNote}`));
  };

  const read = (): void => {
    const shared = decode(location.hash, t.asks.length);
    if (!shared) return;
    hero = shared;
    done(true);
    requestAnimationFrame(() => box.scrollIntoView({ behavior: 'instant' }));
  };
  intro();
  read();
  addEventListener('hashchange', read);
}
