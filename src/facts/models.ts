import { join } from 'node:path';
import { isCode, isOwnCode, isTest } from '../core/files.ts';
import { NO_MODEL } from '../core/checks.ts';
import { readText } from '../platform/files.ts';
import { measured, plural, type Fact, type FactInput } from './types.ts';

/** Проверки «ИИ»: у продукта без модели на все отвечает расчёт. */
export const MODEL_CHECKS = ['М1', 'М3', 'М4', 'М5', 'М6', 'М7', 'М8', 'М11', 'М12', 'М13'] as const;

/** Место, где продукт обращается к модели. `sure` — библиотека, адрес, запуск или файл модели; иначе только похожее слово. */
export interface Place { file: string; line?: number; what: string; sure: boolean }
export interface ModelUse {
  places: Place[];
  /** Код, который прочитать не вышло или язык которого не знаем. */
  blind: string[];
  read: number;
}

const LIB = /(@anthropic-ai\/|@openai\/|\bopenai\b|\banthropic\b|@google\/(generative-ai|genai)|google[-_.]?(generativeai|genai)|generative-ai-(swift|go)|@ai-sdk\/|langchain|llama[-_.]?(index|cpp|kit)|\blitellm\b|\bollama\b|\bmistralai\b|\bcohere(-ai)?\b|\bgroq(-sdk)?\b|\breplicate\b|\btransformers\b|whisper|onnxruntime|tensorflow|\btorch\b|\bmlx\b|mlx-swift|huggingface|bedrock-?runtime)/i;
const MANIFEST = /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|setup\.py|Package\.swift|Podfile|project\.yml|project\.pbxproj|go\.mod|Cargo\.toml|Gemfile|composer\.json|build\.gradle(\.kts)?|libs\.versions\.toml|pom\.xml|pubspec\.yaml|[^/]+\.(csproj|podspec))$/;
const HOST = /(api\.(openai|anthropic|mistral|groq|deepseek|perplexity|together|cohere|replicate|fireworks|cerebras)\.(com|ai|xyz)|api\.x\.ai|(generativelanguage|aiplatform)\.googleapis\.com|openrouter\.ai\/api|openai\.azure\.com|bedrock-runtime|api-inference\.huggingface\.co|localhost:11434|127\.0\.0\.1:11434|\/chat\/completions\b|\/v1\/audio\/transcriptions\b)/i;
const IMPORT = /^\s*(import\s+(FoundationModels|WhisperKit|MLX\w*|LLM\w*|OpenAI|Anthropic|llama|torch|tensorflow|transformers|openai|anthropic)\b|from\s+(openai|anthropic|transformers|torch|llama_cpp)\b)/;
const PROGRAM = /(['"`/])(claude|codex|ollama|gemini|llama-cli|llama-server|whisper-cli|llm)\1|\/bin\/(claude|codex|ollama|gemini)\b/;
const LAUNCH = /spawn|exec|\brun\w*\(|which|Process|launch|command|subprocess|\/bin\//i;
/** Названия поставщиков ищем и внутри имён вроде `ClaudeService`: лишнее совпадение стоит одного вопроса исполнителю, пропуск — ложного «модели нет». */
const VENDOR = /openai|anthropic|claude|gemini|mistral|ollama|llama|deepseek|chatgpt|gigachat|yandexgpt|copilot|perplexity|openrouter|(?<![a-z])(glm|qwen|grok|kimi)(?![a-z])/i;
/** Адреса и поля, которые бывают и у моделей, и у обычного мессенджера. */
const MAYBE = /\/v1\/(messages|responses|embeddings)\b|\brole['"]?\s*[:=]\s*['"](system|user|assistant)['"]/i;
const WORD = /(^|[^a-z])(llms?|gpt|codex|core\s?ml|mlmodel|nlmodel|sfspeechrecognizer|vnrequest|vncoreml\w*|embeddings?|neural)(?![a-z])|LLM|GPT|prompt|(import|canImport\()\s*(CoreML|Speech|NaturalLanguage|Vision|CreateML)\b/i;
const WEIGHTS = /\.(gguf|ggml|onnx|safetensors|mlmodelc?|mlpackage|tflite|pth|ckpt)(\/|$)|(^|\/)ggml-[^/]+\.bin$/i;
/** Код на языке, библиотек и слов которого не знаем: судить по нему нельзя. */
const FOREIGN = /\.(lua|pl|pm|scala|clj[cs]?|exs?|erl|hs|mli?|jl|fsx?|vb|pas|nim|zig|ps1|bat|cmd|groovy|sol|ino|asm|s|wasm|r|v|d|cr|elm|purs|re|rkt|lisp|el)$/i;
const SCRIPT = /\.(sh|zsh|bash|fish|html?|astro|m|sql|ipynb)$/i;
/** Настройки агентов автора и описания: это не продукт. */
const NOTES = /(^|\/)\.(claude|codex|cursor|github|vscode|idea)\/|(^|\/)(CLAUDE|AGENTS|GEMINI)\.md$/i;
const PROMPTS = /(^|\/)(prompts?|system[-_]?prompts?)(\/|\.[a-z]+$)|\.prompt(\.\w+)?$/i;
/** Больше мест не перечисляем: дальше только повторы. */
const MAX = 400;
const LINE = 2000;

/** Строка файла сборки, где названа не зависимость, а сам проект или его ресурс. */
const ABOUT = /^["']?(name|description|summary|keywords|homepage|module)\b/i;
const PACKAGE_LINE: [RegExp, RegExp][] = [
  [/(^|\/)pom\.xml$/, /<(artifactId|groupId)>/],
  [/(^|\/)project\.pbxproj$/, /repositoryURL|productName|SwiftPackage|\.(xc)?framework\b/],
];
const isPackage = (file: string, line: string): boolean => !ABOUT.test(line) && PACKAGE_LINE.every(([f, l]) => !f.test(file) || l.test(line));

const clip = (l: string): string => l.trim().slice(0, 160);

const hinted = (l: string): boolean => HOST.test(l) || VENDOR.test(l) || MAYBE.test(l) || WORD.test(l);

function fromPackage(file: string, text: string): Place[] {
  let v: Record<string, unknown>;
  try { v = JSON.parse(text) as Record<string, unknown>; } catch { return LIB.test(text) ? [{ file, what: 'похоже на библиотеку модели', sure: false }] : []; }
  const names = (k: string): string[] => (typeof v[k] === 'object' && v[k] !== null ? Object.keys(v[k]) : []);
  const place = (n: string, sure: boolean): Place[] => (LIB.test(n) || n === 'ai' ? [{ file, what: `библиотека ${n}`, sure }] : []);
  return [
    ...['dependencies', 'optionalDependencies', 'peerDependencies'].flatMap((k) => names(k).flatMap((n) => place(n, !isTest(file)))),
    ...names('devDependencies').flatMap((n) => place(n, false)),
  ];
}

/** Где продукт обращается к модели. Смотрим и то, что другие расчёты пропускают: скрипты, примеры, сгенерированное. */
export async function modelUse(x: FactInput): Promise<ModelUse> {
  const out: ModelUse = { places: [], blind: [], read: 0 };
  for (const f of [...x.files, ...x.left]) {
    if (NOTES.test(f)) continue;
    if (WEIGHTS.test(f)) out.places.push({ file: f, what: 'файл модели', sure: !isTest(f) });
  }
  out.blind.push(...x.left.filter((f) => !NOTES.test(f) && (isCode(f) || FOREIGN.test(f))));
  for (const f of x.files) {
    if (NOTES.test(f) || WEIGHTS.test(f)) continue;
    const manifest = MANIFEST.test(f);
    if (PROMPTS.test(f)) out.places.push({ file: f, what: 'похоже на запрос к модели', sure: false });
    if (FOREIGN.test(f)) { out.blind.push(f); continue; }
    if (!manifest && !isCode(f) && !SCRIPT.test(f)) continue;
    const text = await readText(join(x.dir, f));
    if (text === null) { out.blind.push(f); continue; }
    out.read += 1;
    if (f.endsWith('package.json')) { out.places.push(...fromPackage(f, text)); continue; }
    const own = isOwnCode(f);
    for (const [i, raw] of text.split('\n').entries()) {
      const l = raw.slice(0, LINE);
      const at = { file: f, line: i + 1, what: clip(l) };
      const bare = l.trim();
      if (manifest) { if (LIB.test(l) && !/^(\/\/|#)/.test(bare)) out.places.push({ ...at, sure: !isTest(f) && isPackage(f, bare) }); continue; }
      const comment = /^(\/\/|\/?\*|#(?!!)|<!--)/.test(bare);
      const sure = own && !comment && (HOST.test(l) || IMPORT.test(l) || (PROGRAM.test(l) && LAUNCH.test(l)));
      // Хвост очень длинной строки не разбираем по словам, но и «чисто» о нём не говорим.
      if (sure || hinted(l) || (raw.length > LINE && hinted(raw))) out.places.push({ ...at, sure });
    }
  }
  return out;
}

/** «Не подходит», только если прочитан весь код и нет ни одного признака. Иначе null: отвечает исполнитель. */
export function noModel(u: ModelUse): Fact | null {
  if (u.places.length > 0 || u.blind.length > 0) return null;
  return {
    verdict: 'na', why: NO_MODEL,
    evidence: [measured('поиск библиотек, адресов и запуска моделей', `прочитано: ${plural(u.read, 'файл', 'файла', 'файлов')}, найдено: 0`)],
  };
}

/** Подсказка исполнителю: где смотреть. Сначала верные места. */
export function modelsText(u: ModelUse): string | null {
  if (u.places.length === 0) return null;
  const line = (p: Place): string => `- ${p.file}${p.line ? `:${p.line}` : ''} — ${p.what}`;
  const list = (sure: boolean): string[] => u.places.filter((p) => p.sure === sure).slice(0, sure ? MAX : 150).map(line);
  const [sure, maybe] = [list(true), list(false)];
  return [
    '# Где продукт обращается к модели', '',
    'Нашла программа по библиотекам, адресам и словам. Это подсказка, где смотреть, а не доказательство.', '',
    ...(sure.length ? ['## Обращения', ...sure, ''] : []), ...(maybe.length ? ['## Похожие слова: может быть и не модель', ...maybe, ''] : []),
  ].join('\n');
}

/** Файлы, от которых зависят ответы модели: после их правки прежний замер качества устарел. */
export function modelFiles(u: ModelUse): string[] {
  const code = u.places.filter((p) => !MANIFEST.test(p.file) && !WEIGHTS.test(p.file) && !isTest(p.file));
  const strong = code.filter((p) => p.sure || PROMPTS.test(p.file) || /system_?prompt|prompt\.\w+$|role['"]?\s*:\s*['"]system/i.test(`${p.what} ${p.file}`));
  return [...new Set((strong.length > 0 ? strong : code).map((p) => p.file))].slice(0, 300);
}
