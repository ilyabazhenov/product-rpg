/** Сайт в site/dist: npx vite-node scripts/site.ts */
import { buildSite } from '../site/build.ts';

const files = await buildSite('site/dist');
for (const [name, text] of files) console.log(`${String(Math.round(Buffer.byteLength(text) / 1024)).padStart(4)} КБ  ${name}`);
