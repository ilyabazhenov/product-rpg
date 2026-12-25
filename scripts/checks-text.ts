/** Текст `docs/checks-<тип>.md` из `checks/*.json`. Правила уровней и проверки приложений описаны вручную в `docs/checks-app.md`. */
import { kitOf } from '../src/core/checks.ts';
import { STAGE_NAMES, TYPE_NAMES, STAT_NAMES } from '../src/core/names.ts';
import { HERO_TYPES, STAGES, type Check, type HeroType } from '../src/core/types.ts';

export const DOC_TYPES = HERO_TYPES.filter((t) => t !== 'app');
const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function checksDoc(type: HeroType): string {
  const [kit, app] = [kitOf(type), kitOf('app')];
  const needed = (i: number): number => kit.checks.filter((c) => STAGES.indexOf(c.from) <= i).length;
  const row = (c: Check): string => {
    const base = app.get(c.id);
    const same = base !== undefined && base.proof === c.proof && base.na === c.na;
    return `| ${c.id} | ${STAGE_NAMES[c.from]} | ${c.weight} | ${cell(c.title)}${c.wound ? ' **ранение**' : ''} | ${same ? 'Как у приложения' : cell(c.proof)} | ${same ? 'Как у приложения' : cell(c.na ?? '—')} |`;
  };
  return [
    `# Проверки для уровней: тип «${TYPE_NAMES[type]}»`,
    `Файл собирает \`npx vite-node scripts/checks-docs.ts\` из \`checks/${type}.json\`. Правьте JSON, а не этот текст. Как считается уровень, написано в [checks-app.md](checks-app.md).`,
    STAGES.map((s, i) => `- ${STAGE_NAMES[s]}: ${needed(i)}`).join('\n'),
    ...kit.stats.map((s) => `## ${STAT_NAMES[s]}\n\n| № | С какой ступени | Вес | Проверка | Чем доказать | Не подходит, если |\n|---|---|---|---|---|---|\n${kit.of(s).map(row).join('\n')}`),
  ].join('\n\n') + '\n';
}
