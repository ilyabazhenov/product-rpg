import { STATS, type Stat } from '../../src/core/types.ts';
import { RUN, SITE } from '../config.ts';
import { FIGHTER, floor, GEAR, SHINY, TRUTH, wall } from '../look.ts';
import { COPY, esc, face, figure, link, pathOf, shell, type Page } from './parts.ts';

/** Клетки примера: y — доказано, a — почти, n — нет, u — не проверено, w — ранение. Строка — характеристика. */
export const GRID: Record<Stat, string> = {
  sec: 'wyyaunyuau', arm: 'yuyynyauuy', tst: 'yynaun', ui: 'yyayyuynau', sp: 'uynun', rel: 'ynyunay', arc: 'yynu', stk: 'yyan', agt: 'ynua', prt: 'nyyuy', ai: 'ynuayunnyu', use: 'yunyuy',
};
const KIND = { y: 'yes', a: 'almost', n: 'no', u: 'unknown', w: 'wound' } as const;

export function home(p: Page): string {
  const t = COPY[p.lang];
  const h = t.hero;
  const first = t.gear.items[0]!;
  const hero = `<section class="stage" data-lens>
  <h1><span class="say-l">${h.left}</span> <span class="say-r">${h.right}</span></h1>
  <div class="stage-floor">
    <div class="pitch"><p class="pitch-main">${h.pitch}</p><p class="lead">${h.lead}</p></div>
    <div class="stage-go">
      ${SITE.download ? `<a class="btn" href="${SITE.download}">${h.download}</a>` : ''}
      <a class="btn${SITE.download ? ' btn-line' : ''}" href="#hero-builder">${h.cta}</a>
      <p class="note">${h.ctaNote}</p>
      ${SITE.download ? '' : `<a class="go" href="${RUN[p.lang]}">${h.run}</a>`}
    </div>
    <div class="stage-find needs-js" role="group" aria-label="${h.lens}">
      <p class="note"><span class="hints"><span class="for-mouse">${h.hintMouse}.</span><span class="for-touch">${h.hintTouch}.</span> </span><span data-lens-count>${h.found(1, h.finds.length)}</span></p>
      <div>${h.finds.map((f, i) => `<button type="button" data-find="${f.stat}"${i === 0 ? ' class="is-found" aria-pressed="true"' : ' aria-pressed="false"'}>${f.name}</button>`).join('')}</div>
    </div>
  </div>
  <div class="stage-fig">
    ${figure(SHINY, 'sh', h.alt, 'shiny')}
    <div class="glass-bg" aria-hidden="true"></div>
    <div class="truth" aria-hidden="true">${figure(TRUTH, 'tr', '')}</div>
    <div class="glass" aria-hidden="true"><span></span></div>
  </div>
  <div class="stage-said">
    <div class="said-face">${face('checking')}</div>
    <p data-lens-said aria-live="polite"><b>${h.finds[0]!.name}</b>${h.finds[0]!.text}</p>
  </div>
</section>`;

  const w = t.how;
  const full = link(p, '/assets/app.webp');
  const how = `<section class="how" id="how">
  <div class="wide">
    <h2>${w.title}</h2>
    <figure class="shot">
      <a href="${full}"><picture><source media="(max-width: 760px)" srcset="${link(p, '/assets/app-phone.webp')}" width="860" height="720"><img src="${full}" width="2000" height="1367" loading="lazy" alt="${esc(`${w.alt}. ${w.open}`)}"></picture></a>
      <figcaption class="note">${w.caption}</figcaption>
    </figure>
    <ol class="steps">${w.steps.map((x) => `<li><h3>${x.h}</h3><p>${x.p}</p></li>`).join('')}</ol>
    <p class="note limits">${w.limits}</p>
  </div>
</section>`;

  const v = t.versus;
  const versus = `<section class="versus">
  <div class="wide">
    <h2>${v.title}</h2>
    <p class="lead">${v.intro}</p>
    <table>
      <thead><tr><th scope="col"><span class="vh">${v.label}</span></th><th scope="col">${v.chat}</th><th scope="col">${v.app}</th></tr></thead>
      <tbody>${v.rows.map((r) => `<tr><th scope="row">${r.what}</th><td data-by="${v.chat}">${r.chat}</td><td data-by="${v.app}">${r.app}</td></tr>`).join('')}</tbody>
    </table>
  </div>
</section>`;

  /** Есть готовая сборка — звать к исходникам незачем. */
  const run = SITE.download ? '' : `<section class="run">
  <div class="wide">
    <div><h2>${t.run.title}</h2><p class="lead">${t.run.text}</p></div>
    <div class="run-go"><a class="btn" href="${RUN[p.lang]}">${t.run.cta}</a><a class="go" href="${SITE.repo}">${t.run.code}</a></div>
  </div>
</section>`;

  const cuts = `<section class="cuts ink">
  <div class="wide">
    <h2>${t.cuts.title}</h2>
    <p class="lead">${t.cuts.intro}</p>
    <ul>${t.cuts.items.map((c) => `<li data-cut><del><span class="vh">${t.cuts.was}: </span>${c.out}</del><ins><span class="vh">${t.cuts.became}: </span>${c.now}</ins></li>`).join('')}</ul>
  </div>
</section>`;

  const gear = `<section class="gear" data-gear style="--wall:${wall('teal')};--floor:${floor('teal')}">
  <div class="gear-show">
    <div class="gear-fig" data-gear-fig>${figure(GEAR, 'gr', '')}</div>
    <div class="gear-pull needs-js">
      <label for="gear-level"><span data-gear-label>${t.gear.level(first.name, 8)}</span></label>
      <input id="gear-level" type="range" min="1" max="10" value="8">
    </div>
  </div>
  <div class="gear-list">
    <h2>${t.gear.title}</h2>
    <p class="lead">${t.gear.intro}</p>
    <ol>${t.gear.items.map((g, i) => `<li><button type="button" data-stat="${g.stat}" aria-expanded="${i === 0}"><span class="g-gear">${g.gear}</span><span class="g-name">${g.name}</span></button>
      <div class="g-more"><p>${g.text}</p><ul>${g.checks.map((c) => `<li>${c}</li>`).join('')}</ul></div></li>`).join('')}</ol>
    <a class="go" href="${pathOf(p, 'checks')}">${t.gear.all}</a>
  </div>
</section>`;

  const proof = `<section class="proof">
  <div class="wide">
    <h2>${t.proof.title}</h2>
    <p class="lead">${t.proof.intro}</p>
    <div class="court">${t.proof.rows.map((r) => `<article class="court-${r.face}">
      ${face(r.face)}
      <div class="court-says"><p class="note">${t.proof.model}</p><p class="court-claim">${r.says}</p><p class="court-where">${esc(r.where)}</p></div>
      <div class="court-prog"><p class="note">${t.proof.check}</p><p>${r.program}</p></div>
      <p class="stamp">${r.verdict}</p>
    </article>`).join('')}</div>
    <p class="note">${t.proof.example}</p>
    <figure class="fact"><p>${t.proof.stat}</p><figcaption><a href="https://survey.stackoverflow.co/2026" rel="noopener">${t.proof.source}</a></figcaption></figure>
  </div>
</section>`;

  const s = t.trial;
  const trial = `<section class="trial" id="trial" data-trial>
  <div class="trial-text">
    <h2>${s.title}</h2>
    <p class="lead">${s.intro}</p>
    <fieldset class="bet needs-js"><legend>${s.bet}</legend><div>${Array.from({ length: 13 }, (_, i) => `<label><input type="radio" name="bet" value="${i}"><span>${i}</span></label>`).join('')}</div></fieldset>
    <div class="trial-go needs-js"><button type="button" class="btn btn-gold" data-strike disabled>${s.start}</button><span class="note" data-trial-hint>${s.waiting}</span></div>
    <div class="trial-end" data-trial-end tabindex="-1" hidden></div>
    <p class="note">${s.demo} <a href="${pathOf(p, 'tests')}">${s.more}</a></p>
  </div>
  <div class="trial-arena" data-arena>${figure(FIGHTER, 'ft', s.alt)}<div class="arrows" aria-hidden="true"></div></div>
  <ol class="trial-log" aria-label="${s.log}">${s.strikes.map((k) => `<li><span class="k-text">${k.text}</span><span class="k-res">${k.by ? `${s.blocked}: ${s.by(k.by)}` : `${s.missed}: ${s.nobody}`}</span></li>`).join('')}</ol>
</section>`;

  const q = t.quest;
  const order = t.gear.items.map((g) => g.stat).filter((x) => STATS.includes(x));
  const quest = `<section class="quest">
  <div class="wide">
    <h2>${q.title}</h2>
    <p class="lead">${q.intro}</p>
    <div class="quest-box">
      <div>
        <div class="hundred" role="img" aria-label="${esc(q.gridAlt)}">${order.map((stat) => `<span class="h-name">${t.gear.items.find((g) => g.stat === stat)!.name}</span><span class="h-row">${[...GRID[stat]].map((c) => `<i class="c-${KIND[c as keyof typeof KIND]}"></i>`).join('')}</span>`).join('')}</div>
        <p class="legend" aria-hidden="true">${(['yes', 'almost', 'no', 'unknown', 'wound'] as const).map((k) => `<span><i class="c-${k}"></i>${q.legend[k]}</span>`).join('')}</p>
      </div>
      <div class="quest-side">
        <article class="quest-card"><p class="note">${q.label}</p><h3>${q.name}</h3><p>${q.why}</p><p class="gain">${q.gain}</p></article>
        <h3 class="after">${q.stepsTitle}</h3>
        <ol>${q.steps.map((x) => `<li>${x}</li>`).join('')}</ol>
      </div>
    </div>
    <p class="note">${q.sample}</p>
  </div>
</section>`;

  const b = t.build;
  const build = `<section class="build" id="hero-builder" data-build data-run="${SITE.download ?? RUN[p.lang]}" data-run-text="${SITE.download ? h.download : t.build.run}" style="--wall:${wall('blue')};--floor:${floor('blue')}">
  <div class="build-fig" data-build-fig>${figure({ beast: 'raccoon', hue: 'blue', levels: {}, mode: 'fog' }, 'bl', b.alt)}</div>
  <div class="build-ask">
    <h2>${b.title}</h2>
    <div data-build-panel><p class="lead">${b.intro}</p><noscript><p>${b.noscript} <a href="${pathOf(p, 'checks')}">${t.gear.all}</a></p></noscript></div>
  </div>
</section>`;

  const f = t.self;
  const row = (key: string, text: string, a: string, v: string): string => `<li${v === 'wait' ? ' class="needs-js"' : ''} data-self="${key}" data-v="${v}"><span class="s-v">${v === 'wait' ? f.counting : f[v as 'yes' | 'no' | 'unknown']}</span><span class="s-q">${text}</span><span class="s-a">${a}</span></li>`;
  const self = `<section class="self ink" data-self-check>
  <div class="wide">
    <h2>${f.title}</h2>
    <p class="lead">${f.intro}</p>
    <ul>${(Object.keys(f.rows) as (keyof typeof f.rows)[]).map((k) => row(k, f.rows[k].q, '', 'wait')).join('')}${f.fixed.map((r, i) => row(`f${i}`, r.q, r.a, r.v)).join('')}</ul>
    <div class="self-end needs-js">${face('proven')}<div><p class="self-level" data-self-level aria-live="polite"></p><p>${f.end}</p></div></div>
  </div>
</section>`;

  const faq = `<section class="faq" id="faq">
  <div class="wide">
    <h2>${t.faq.title}</h2>
    <div>${t.faq.items.map((i) => `<details><summary><h3>${i.q}</h3></summary><p>${i.a}</p></details>`).join('')}</div>
  </div>
</section>`;

  return shell(p, [hero, how, versus, proof, quest, trial, gear, build, run, cuts, self, faq].join('\n'));
}
