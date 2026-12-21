/** Сервисы с протоколом OpenAI, которые не надо вписывать руками. Моделей здесь нет: их список отдаёт сам сервис. */
export interface Service { id: string; name: string; url: string; /** Где взять ключ; `null` — ключ не нужен. */ keys: string | null }

export const SERVICES: readonly Service[] = [
  { id: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com', keys: 'https://platform.deepseek.com/api_keys' },
  { id: 'openrouter', name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', keys: 'https://openrouter.ai/settings/keys' },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', keys: 'https://platform.openai.com/api-keys' },
  { id: 'ollama', name: 'Ollama', url: 'http://localhost:11434/v1', keys: null },
];
