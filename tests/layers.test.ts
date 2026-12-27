import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
/** Что слою разрешено знать. Соседи по слою друг друга не знают: их связывают только сценарии. */
const MAY: Record<string, string[]> = {
  lang: [],
  core: ['lang'], contract: ['core', 'lang'], mcp: ['core', 'lang'], platform: ['lang'],
  sources: ['platform', 'core', 'lang'], facts: ['platform', 'core', 'lang'], runners: ['platform', 'core', 'lang'], trial: ['platform', 'core', 'lang'], store: ['platform', 'core', 'contract', 'lang'], link: ['platform', 'core', 'lang'],
  app: ['sources', 'facts', 'runners', 'trial', 'store', 'link', 'platform', 'core', 'contract', 'mcp', 'lang'],
  engine: ['app', 'platform', 'contract', 'lang'],
  main: ['contract', 'link', 'platform', 'lang'], preload: ['contract', 'lang'],
  ui: ['contract', 'core', 'lang'],
};
const NODE = /^(node:|electron)/;

describe('слои', () => {
  it('каждый знает только о тех, что ниже', () => {
    const bad: string[] = [];
    for (const f of files) {
      const layer = f.split('/')[0]!;
      const may = MAY[layer];
      if (!may) { bad.push(`${f}: неизвестный слой`); continue; }
      for (const m of readFileSync(join('src', f), 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        const to = m[1]!;
        if (to.startsWith('.')) {
          const target = normalize(join(dirname(f), to)).split('/')[0]!;
          if (target !== layer && target !== '..' && !may.includes(target)) bad.push(`${f} → ${to}`);
        } else if (NODE.test(to) && (layer === 'lang' || layer === 'core' || layer === 'contract' || layer === 'mcp' || layer === 'ui')) bad.push(`${f} → ${to}`);
        else if (to.startsWith('electron') && layer !== 'main' && layer !== 'preload') bad.push(`${f} → ${to}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('файлы не разрастаются', () => {
    const long = files.map((f) => [f, readFileSync(join('src', f), 'utf8').split('\n').length] as const).filter(([, n]) => n > 600);
    expect(long).toEqual([]);
  });
});
