#!/usr/bin/env node
/** Подставной Claude Code: отвечает по плану из файла рядом, сеть и модель не нужны. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
if (args[0] === '--version') { console.log('2.1.288 (Claude Code)'); process.exit(0); }
if (args[0] === '--help') { console.log('--restricted --safe-mode --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts --tools --settings --json-schema --effort --model --output-format'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: !existsSync(join(here, 'logged-out')), authMethod: 'claude.ai' })); process.exit(0); }

const prompt = readFileSync(0, 'utf8');
const plan = JSON.parse(readFileSync(join(here, 'plan.json'), 'utf8'));
const run = /Номер оценки: (\w+)/.exec(prompt)[1];
const ids = [...prompt.matchAll(/^### (\S+)\. /gm)].map((m) => m[1]);
const none = { file: null, line: null, quote: null, commit: null, command: null, output: null, date: null, url: null, where: null };
const answer = (id) => {
  const a = plan.answers[id] ?? plan.answers['*'];
  const evidence = a.verdict === 'неизвестно' || a.verdict === 'не подходит' ? [] : a.verdict === 'нет' ? [{ ...none, kind: 'searched', where: ['src', 'README.md'] }] : [{ ...none, kind: 'quote', file: plan.file, line: plan.line, quote: plan.quote }];
  return { id, exceptions: a.verdict === 'почти' ? ['одно место'] : [], evidence, ...a };
};
/** «Попробуй опровергнуть»: по умолчанию исключений нет, `plan.hunt` задаёт другое. */
const RATE = { way: 'обычная работа', cost: 'потеря', story: 'Вы закрыли программу и потеряли запись.' };
/** В планах тестов вместо двух ответов о важности стоит одно слово `harm`. */
const rated = ({ harm, ...x }) => (harm === undefined || x.way ? x : { ...RATE, cost: harm === 'опасно' ? 'потеря' : 'помеха', named: null, ...x });
const inWords = (p) => ({ ...p, flaws: p.flaws.map(rated) });
const probe = (id) => inWords({ id, outcome: 'не нашёл', places: [{ file: plan.file, what: 'главное место' }, { file: 'README.md', what: 'описание' }], flaws: [], fixed: [], why: 'Просмотрено', ...plan.hunt?.[id] });
/** Перепроверка «опасно»: по умолчанию опасность подтверждается. */
const doubts = [...prompt.matchAll(/^Находка (\d+)\. /gm)].map((m) => ({ n: Number(m[1]), ...RATE, verdict: 'нарушение', why: 'Данные пропадут', file: plan.file, line: 1, quote: plan.quote, ...plan.recheck }));
const out = prompt.includes('Кто им пользуется:') ? { run, picks: plan.picks ?? [1] } : prompt.includes('В touched верни номер') ? { run, touched: plan.touched ?? [] } : /Перепроверь каждую находку|Нарушение ли это\?/.test(prompt) ? { run, findings: doubts } : prompt.includes('Попробуй опровергнуть') ? { run, checks: ids.map(probe) } : ids.length ? { run, summary: plan.summary, unreleased: null, answers: ids.map(answer) } : { run, attacks: plan.attacks };
console.log(JSON.stringify({ type: 'system', subtype: 'init', model: plan.model }));
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: plan.file } }] } }));
/** Файл `hold` держит всех, а с буквами проверок внутри — только этих. */
const held = () => { try { const only = readFileSync(join(here, 'hold'), 'utf8'); return !only || only.includes(ids[0]?.[0]); } catch { return false; } };
const broken = plan.broken && ids[0]?.[0] === plan.broken;
const wait = () => held() ? setTimeout(wait, 50) : broken ? console.log(JSON.stringify({ type: 'result', is_error: true, result: 'Модель читала проект, но ответа так и не сдала' })) : console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: out, usage: { input_tokens: 100, output_tokens: 50 }, total_cost_usd: 0.01, modelUsage: { [plan.model]: { outputTokens: 50 } } }));
wait();
