import { describe, expect, it } from 'vitest';
import { productUrls } from '../src/facts/site.ts';
import type { FactInput } from '../src/facts/types.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { put, tmp } from './helpers.ts';

const urls = async (files: Record<string, string>, repos: string[] = []): Promise<string[]> => {
  const dir = tmp();
  put(dir, files);
  const x: FactInput = { git: createGit(createPrograms()), repo: null, dir, files: Object.keys(files), left: [], net: null, now: 0 };
  return [...(await productUrls(x, repos)).keys()];
};

describe('адреса продукта', () => {
  it('сайт, загрузка и обращения — да; пример, лицензия, счётчик и чужая программа — нет', async () => {
    expect(await urls({
      'README.md': '[![b](https://img.shields.io/github/v/release/me/widget)](https://github.com/me/widget/releases/latest) [Website](https://me.github.io/widget/)\nОбновляет [Sparkle](https://sparkle-project.org). Адрес: `https://portal.company.com` или https://mail.company.com\n[issue](https://github.com/me/widget/issues) [lib](https://github.com/other/lib) [Privacy Policy](https://www.cloudflare.com/privacypolicy/) **https://github.com/me/widget/issues**',
      'docs/index.html': '<link rel="canonical" href="https://me.github.io/widget/"><link rel="preconnect" href="https://fonts.gstatic.com"><meta property="og:image" content="https://me.github.io/widget/hero.png">{"@id":"https://me.github.io/widget/#app","license":"https://opensource.org/licenses/MIT"}<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>',
    }, ['me/widget'])).toEqual(['https://github.com/me/widget/releases/latest', 'https://me.github.io/widget/', 'https://github.com/me/widget/issues']);
  });
  it('свой сервер узнаём по package.json, главной странице, подписи ссылки и имени репозитория', async () => {
    expect(await urls({ 'package.json': '{"homepage":"https://ticket.dev","bugs":{"url":"https://help.example.net/new"}}', 'README.md': 'https://ticket.dev/docs https://api.vendor.ai/v4' })).toEqual(['https://ticket.dev/', 'https://help.example.net/new', 'https://ticket.dev/docs']);
    expect(await urls({ 'web/index.html': '<meta property="og:url" content="https://notes.app/"><a href="https://notes.app/privacy/">x</a>' })).toEqual(['https://notes.app/', 'https://notes.app/privacy/']);
    expect(await urls({ 'README.md': '**[Скачать для Mac](https://dl.some.host/a.dmg)** [Download Xcode](https://developer.apple.com/xcode/)' })).toEqual(['https://dl.some.host/a.dmg']);
    expect(await urls({ 'README.md': 'https://station.app/privacy/ https://other.app/' }, ['me/station'])).toEqual(['https://station.app/privacy/']);
  });
  it('адрес на общем сервере не делает своим весь сервер', async () => {
    expect(await urls({ 'package.json': '{"homepage":"https://github.com/me/app#readme","repository":{"type":"git","url":"git+https://github.com/me/app.git"}}', 'README.md': 'https://github.com/other/tool https://github.com/me/app/issues' }))
      .toEqual(['https://github.com/me/app', 'https://github.com/me/app.git', 'https://github.com/me/app/issues']);
    expect(await urls({ 'README.md': '[Support](https://t.me/mychat) https://t.me/other' })).toEqual(['https://t.me/mychat']);
  });
  it('своих адресов нет — открывать нечего', async () => {
    expect(await urls({ 'README.md': 'https://opensource.org/licenses/MIT https://github.com/ https://nodejs.org' })).toEqual([]);
  });
});
