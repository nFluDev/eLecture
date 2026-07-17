import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../config/config';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const num = (v: string | undefined, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};

/**
 * Groq client (OpenAI-compatible chat completions, project.md §6).
 * Free-tier aware: requests are serialized with a minimum interval, 429s get
 * exponential backoff, and fallback models are tried in order (§20).
 */
@Injectable()
export class GroqService {
  private readonly logger = new Logger(GroqService.name);
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private readonly minIntervalMs = num(process.env.AI_REQUEST_INTERVAL_MS, 2500);

  get enabled(): boolean {
    return Boolean(config.groq.apiKey);
  }

  private models(): string[] {
    return [config.groq.model, ...config.groq.fallbackModels];
  }

  /** Serializes all AI calls through a single queue (TPM protection). */
  private schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastRequestAt = Date.now();
      return task();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async request(
    messages: ChatMessage[],
    stream: boolean,
    model: string,
  ): Promise<Response> {
    return fetch(`${config.groq.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.groq.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: config.groq.maxTokens,
        temperature: config.groq.temperature,
        stream,
      }),
    });
  }

  private async withRetries<T>(
    fn: (model: string) => Promise<T | 'RETRY'>,
  ): Promise<T> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('AI servisi yapılandırılmamış (GROQ_API_KEY boş).');
    }
    for (const model of this.models()) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await fn(model);
        if (result !== 'RETRY') return result;
        const backoff = 2000 * 2 ** attempt;
        this.logger.warn(`Groq ${model} 429/hata — ${backoff}ms bekleniyor (deneme ${attempt + 1})`);
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
    throw new ServiceUnavailableException('AI servisi şu anda yanıt veremiyor. Lütfen tekrar deneyin.');
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    return this.schedule(() =>
      this.withRetries<string>(async (model) => {
        const res = await this.request(messages, false, model);
        if (res.status === 429 || res.status >= 500) return 'RETRY';
        if (!res.ok) {
          const body = await res.text();
          this.logger.error(`Groq hata ${res.status}: ${body.slice(0, 300)}`);
          return 'RETRY';
        }
        const data = (await res.json()) as {
          choices: Array<{ message: { content: string } }>;
        };
        return this.stripReasoning(data.choices[0]?.message.content ?? '');
      }),
    );
  }

  /** Streams content deltas; reasoning blocks of qwen are filtered out. */
  async streamTo(
    messages: ChatMessage[],
    onChunk: (text: string) => void,
  ): Promise<void> {
    await this.schedule(() =>
      this.withRetries<boolean>(async (model) => {
        const res = await this.request(messages, true, model);
        if (res.status === 429 || res.status >= 500) return 'RETRY';
        if (!res.ok || !res.body) return 'RETRY';

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let inThink = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload) as {
                choices: Array<{ delta?: { content?: string } }>;
              };
              let delta = json.choices[0]?.delta?.content ?? '';
              if (!delta) continue;
              // Filter <think>...</think> reasoning of qwen models.
              if (inThink) {
                const end = delta.indexOf('</think>');
                if (end === -1) continue;
                delta = delta.slice(end + 8);
                inThink = false;
              }
              const start = delta.indexOf('<think>');
              if (start !== -1) {
                const end = delta.indexOf('</think>', start);
                if (end === -1) {
                  delta = delta.slice(0, start);
                  inThink = true;
                } else {
                  delta = delta.slice(0, start) + delta.slice(end + 8);
                }
              }
              if (delta) onChunk(delta);
            } catch {
              // partial JSON line; ignored
            }
          }
        }
        return true;
      }),
    );
  }

  private stripReasoning(text: string): string {
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  }
}
