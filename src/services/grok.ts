import type { GrokMessage, GrokStreamChunk, MessageMetadata } from '../types/index.js';
import { log } from '../utils/logger.js';

// Groq (console.groq.com) — fast inference, OpenAI-compatible API
const GROK_BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const MAX_TOKENS = 8192;

// Groq retired the `groq/compound*` models; map any retired/unknown id (incl.
// older saved conversations using `grok-3-mini` or `groq/compound`) to a live one.
const VALID_MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b']);
function normalizeModel(model?: string): string {
  return model && VALID_MODELS.has(model) ? model : DEFAULT_MODEL;
}

export interface StreamCallbacks {
  onChunk: (text: string) => void;
  onComplete: (metadata: MessageMetadata) => void;
  onError: (error: Error) => void;
}

export class GrokService {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async streamChat(
    messages: GrokMessage[],
    model = DEFAULT_MODEL,
    temperature = 0.7,
    signal?: AbortSignal
  ): Promise<ReadableStream<string>> {
    const response = await fetch(`${GROK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: normalizeModel(model),
        messages,
        stream: true,
        temperature,
        max_tokens: MAX_TOKENS,
      }),
      signal,
    });

    if (!response.ok) {
      const body = await response.text();
      log({ level: 'error', message: 'Grok API error', status: response.status, body: body.slice(0, 500) });
      throw new GrokError(response.status, body);
    }

    if (!response.body) {
      throw new Error('Grok API returned empty body');
    }

    return this.parseSSEStream(response.body);
  }

  private parseSSEStream(body: ReadableStream<Uint8Array>): ReadableStream<string> {
    const decoder = new TextDecoder();
    let buffer = '';

    return new ReadableStream<string>({
      async start(controller) {
        const reader = body.getReader();

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed === 'data: [DONE]') continue;
              if (!trimmed.startsWith('data: ')) continue;

              try {
                const json = trimmed.slice(6);
                const chunk = JSON.parse(json) as GrokStreamChunk;
                const text = chunk.choices[0]?.delta?.content;
                if (text) controller.enqueue(text);
              } catch {
                // Skip malformed SSE chunks
              }
            }
          }
        } catch (err) {
          controller.error(err);
        } finally {
          controller.close();
          reader.releaseLock();
        }
      },
    });
  }

  async complete(
    messages: GrokMessage[],
    model = DEFAULT_MODEL,
    temperature = 0.7
  ): Promise<string> {
    const response = await fetch(`${GROK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: normalizeModel(model),
        messages,
        stream: false,
        temperature,
        max_tokens: 256,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new GrokError(response.status, body);
    }

    const data = await response.json() as {
      choices: Array<{ message: { content: string } }>;
    };

    return data.choices[0]?.message?.content ?? '';
  }
}

export class GrokError extends Error {
  constructor(public readonly status: number, public readonly body: string) {
    super(`Grok API error ${status}`);
    this.name = 'GrokError';
  }

  isRateLimited(): boolean { return this.status === 429; }
  isAuthError(): boolean { return this.status === 401 || this.status === 403; }
  isClientError(): boolean { return this.status >= 400 && this.status < 500; }
}

export function getAvailableModels(): Array<{ id: string; name: string; description: string }> {
  return [
    { id: 'openai/gpt-oss-120b', name: 'GPT OSS 120B', description: 'Best quality — powerful coding & reasoning' },
    { id: 'openai/gpt-oss-20b', name: 'GPT OSS 20B', description: 'Fast & lightweight' },
    { id: 'qwen/qwen3.8-27b', name: 'Qwen3 27B', description: 'Strong reasoning alternative' },
  ];
}
