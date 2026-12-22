/** Пишет описания наборов проверок: `npx vite-node scripts/checks-docs.ts`. */
import { writeFileSync } from 'node:fs';
import { checksDoc, DOC_TYPES } from './checks-text.ts';

for (const t of DOC_TYPES) writeFileSync(`docs/checks-${t}.md`, checksDoc(t));
