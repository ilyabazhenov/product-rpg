import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { mayRead, onGithub } from '../src/core/consent.ts';
import { Drafts } from '../src/ui/drafts.ts';
import { APP, BY, closeAll, draft, engine, fake, no } from './appWorld.ts';
import { repo } from './helpers.ts';

afterEach(closeAll);

const folder = (remote: string | null) => ({ kind: 'folder' as const, remote });

it('согласие только на код данных с GitHub не открывает', () => {
  expect([onGithub({ sources: [folder(null)] }), onGithub({ sources: [folder(null), folder('o/r')] }), onGithub({ sources: [{ kind: 'repo' }] })]).toEqual([false, true, true]);
  expect(mayRead({ sources: [folder(null)], readers: ['claude'] }, 'claude')).toBe(true);
  expect(mayRead({ sources: [folder('o/r')], readers: ['claude'] }, 'claude')).toBe(false);
  expect(mayRead({ sources: [folder('o/r')], readers: ['claude'], githubReaders: ['claude'] }, 'claude')).toBe(true);
  expect(mayRead({ sources: [folder('o/r')], readers: ['claude'], githubReaders: ['claude'] }, 'codex')).toBe(false);
  expect(mayRead({ sources: [folder('o/r')], readers: [], githubReaders: ['claude'] }, 'claude')).toBe(false);
});

it('прежнее согласие у продукта с GitHub спрашиваем заново, один раз', async () => {
  const f = fake(no);
  const e = await engine(f);
  const id = await e.api.addHero(draft(repo(APP)));
  await e.close();
  const path = join(e.dir, 'heroes', `${id}.json`);
  const h = JSON.parse(readFileSync(path, 'utf8')) as Hero;
  writeFileSync(path, JSON.stringify({ ...h, readers: ['claude'], sources: h.sources.map((s) => ({ ...s, remote: 'o/r' })) }));
  const next = await engine(f, e.dir);
  await expect(next.api.assess(id, ['ui'], BY, false)).rejects.toThrow('данные о нём с GitHub');
  expect(f.asks).toEqual([]);
  await next.api.assess(id, ['ui'], BY, true);
  await next.idle();
  expect(await next.view(id)).toMatchObject({ readers: ['claude'], githubReaders: ['claude'] });
  await next.api.assess(id, ['ui'], BY, false);
  await next.idle();
});

it('у каждого проекта своя начатая карточка', () => {
  const d = new Drafts<{ name: string }>();
  d.keep('a', { name: 'Первый' });
  d.keep('b', { name: 'Второй' });
  expect(d.take('a')).toEqual({ name: 'Первый' });
  expect([d.take('a'), d.take('нет'), d.take('b')]).toEqual([undefined, undefined, { name: 'Второй' }]);
});
