import { readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../src/contract/state.ts';
import { retype } from '../src/app/usage.ts';
import { kitOf } from '../src/core/checks.ts';
import { HERO_TYPES } from '../src/core/types.ts';
import { EMPTY_USAGE } from '../src/core/usage.ts';
import { BY, APP, yes, no, fake, engine, draft, closeAll } from './appWorld.ts';
import { library } from './fakeVitest.ts';
import { repo } from './helpers.ts';

const KIT = kitOf('app');
afterEach(closeAll);

describe('другие типы', () => {
  for (const type of HERO_TYPES.filter((t) => t !== 'app' && kitOf(t).of('tst').length > 0)) it(`${type}: спрашиваем только своё, готовность и бой есть, чужие ответы переживают перезапуск`, async () => {
    const d = repo(APP);
    symlinkSync(library(), join(d, 'node_modules'));
    const f = fake((id) => (id === 'А1' ? no(id) : yes(id)), { attacks: () => [{ title: 'Сумма неверна', file: 'src/sum.ts', before: 'a + b', after: 'a - b', hidden: true }] });
    const e = await engine(f);
    const kit = kitOf(type);
    const id = await e.api.addHero(draft(d, { type }));
    await e.api.assess(id, [...kit.assessed], BY, true);
    await e.idle();
    const asked = [...f.asks, ...f.hunts].flatMap((a) => a.ids);
    expect(asked.filter((x) => !kit.get(x))).toEqual([]);
    expect(asked).toContain(kit.checks.find((c) => c.by === 'model' && !KIT.get(c.id))!.id);
    const h = await e.view(id);
    expect(h.left).toBeNull();
    expect(h.ready.map((r) => r.stage)).toEqual(['me', 'circle', 'all']);
    expect(h.ready[2]!.level).toBe(h.level.level);
    expect(h.quests.some((q) => q.checks.includes('А1'))).toBe(true);
    expect(h.canRetype).toBe(false);
    await expect(e.api.updateHero(id, { type: 'app' })).rejects.toThrow('уже изучали');
    await e.api.trial(id, 6, { command: 'npm test', install: null }, BY, true);
    await e.idle();
    expect((await e.view(id)).answers['К1']).toMatchObject({ verdict: 'yes' });
    // Прежняя программа не поймёт эти ответы и не должна их стереть.
    expect((JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as { version: number }).version).toBe(2);
    const was = (await e.view(id)).answers;
    await e.close();
    expect((await (await engine(f, e.dir)).view(id)).answers).toEqual(was);
  });
  it('согласие дано на код: со сменой типа оно остаётся', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    const h = { ...JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as Hero, readers: ['claude' as const] };
    retype(h, 'web');
    expect([h.type, h.readers]).toEqual(['web', ['claude']]);
  });

  it('тип меняется, пока героя не изучали; форма владельца остаётся', async () => {
    const e = await engine(fake(yes));
    const id = await e.api.addHero(draft(repo(APP)));
    await e.api.updateHero(id, { stage: 'me' });
    await e.api.saveUsage(id, { ...EMPTY_USAGE, weeks: 4, at: new Date().toISOString().slice(0, 10) });
    await e.api.updateHero(id, { type: 'web' });
    const h = await e.view(id);
    expect([h.type, h.canRetype, h.answers['Ц5']!.verdict]).toEqual(['web', true, 'yes']);
    await expect(e.api.updateHero(id, { type: 'game' as 'app' })).rejects.toThrow('Такого типа нет');
    expect((JSON.parse(readFileSync(join(e.dir, 'heroes', `${id}.json`), 'utf8')) as { type: string }).type).toBe('web');
  });
});
