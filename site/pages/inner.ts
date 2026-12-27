import data from '../../checks/app.json' with { type: 'json' };
import english from '../../checks/en/app.json' with { type: 'json' };
import type { Check, Stat } from '../../src/core/types.ts';
import { draw, floor, GEAR, wall } from '../look.ts';
import { COPY, esc, face, link, pathOf, shell, type Page } from './parts.ts';

/** Куда смотреть на рисунке героя, чтобы видеть одну часть снаряжения. */
const CROP: Record<Stat, string> = {
  sec: '126 138 116 116', arm: '62 106 116 116', tst: '10 128 100 100', ui: '46 178 130 130', sp: '50 200 120 100', rel: '-34 -34 100 100', arc: '70 178 100 100', stk: '54 96 130 110', agt: '176 12 100 100', prt: '28 186 90 90', ai: '-40 80 100 100', use: '172 190 106 106',
};

const CHECKS = data.checks as unknown as Check[];
const EN: Record<string, { title: string }> = english.own;

export function checks(p: Page): string {
  const t = COPY[p.lang];
  const c = t.checks;
  const groups = t.gear.items.map((g) => {
    const list = CHECKS.filter((x) => x.stat === g.stat);
    return `<section class="group" id="${g.stat}">
    <div class="group-pic"><svg viewBox="${CROP[g.stat]}" aria-hidden="true"><use href="#hero"/></svg></div>
    <div class="group-text"><h2>${g.name}<span>${g.gear}</span></h2>
    <p class="prove"><b>${c.prove}.</b> ${c.how[g.stat]}</p>
    <ol>${list.map((x, i) => `<li${x.wound ? ' class="is-danger"' : ''}><span class="n">${i + 1}</span>${esc(p.lang === 'ru' ? x.title : EN[x.id]!.title)}${x.wound ? ` <em>${c.danger}</em>` : ''} <small class="weight">${c.weight} ${x.weight}</small></li>`).join('')}</ol></div>
  </section>`;
  }).join('\n');
  const danger = CHECKS.filter((x) => x.wound).length;
  return shell(p, `<section class="plain-top"><div class="wide"><h1>${c.title}</h1><p class="lead">${c.lead}</p></div></section>
<svg width="0" height="0" class="vh" aria-hidden="true"><defs><g id="hero">${draw(GEAR, 'g')}</g></defs></svg>
<div class="sheet" style="--wall:${wall('teal')};--floor:${floor('teal')}">
  <aside class="rules"><h2>${c.rulesTitle}</h2><ul>${c.rules.map((r) => `<li>${r}</li>`).join('')}</ul>
    <nav aria-label="${c.toc}">${t.gear.items.map((g) => `<a href="#${g.stat}"${CHECKS.some((x) => x.stat === g.stat && x.wound) ? '' : ' class="safe"'}>${g.name}</a>`).join('')}</nav></aside>
  <div class="groups">
    <label class="only"><input type="checkbox" id="only"><span><b>${c.only}</b>${c.onlyNote(danger)}</span></label>
    ${groups}
  </div>
</div>
${next(c.ctaTitle, c.ctaText, `${pathOf(p, 'home')}#hero-builder`, t.hero.cta)}`);
}

const next = (title: string, text: string, href: string, cta: string): string => `<section class="next"><div class="wide">${face('checking')}<div><h2>${title}</h2><p class="lead">${text}</p><a class="btn" href="${href}">${cta}</a></div></div></section>`;

export function tests(p: Page): string {
  const t = COPY[p.lang];
  const c = t.tests;
  const task = t.build.asks.find((a) => a.stat === 'tst')!.task;
  const code = (s: string): string => `<pre><code>${esc(s)}</code></pre>`;
  const parts = c.parts.map((x) => `<section><h2>${x.h}</h2><div>
    ${x.p.map((s) => `<p>${s}</p>`).join('')}${x.code ? code(x.code) : ''}${(x.after ?? []).map((s) => `<p>${s}</p>`).join('')}${x.code2 ? code(x.code2) : ''}
    ${x.source ? `<p class="note"><a href="${x.source.url}" rel="noopener">${x.source.text}</a></p>` : ''}
    ${x.task ? `<div class="task" data-copy-box><p>${task}</p><button type="button" class="btn" data-copy>${t.build.copy}</button></div>` : ''}</div></section>`).join('\n');
  return shell(p, `<section class="plain-top"><div class="wide"><h1>${c.title}</h1><p class="lead">${c.lead}</p></div></section>
<article class="read">${parts}</article>
${next(c.ctaTitle, c.ctaText, `${pathOf(p, 'home')}#trial`, c.cta)}`);
}

export function notFound(p: Page): string {
  const t = COPY[p.lang];
  return shell(p, `<section class="lost">${face('unknown')}<h1>${t.notFound.title}</h1><p class="lead">${t.notFound.text} <span lang="en">${COPY.en.notFound.text}</span></p><p><a class="btn" href="${link(p, '/')}">${t.notFound.back}</a> <a class="btn btn-line" href="${link(p, '/en/')}" lang="en">${COPY.en.notFound.back}</a></p></section>`);
}
