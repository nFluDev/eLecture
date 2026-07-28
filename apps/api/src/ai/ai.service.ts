import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../config/config';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Kurum içi AI istemcisi (OpenAI uyumlu chat completions, project.md §6).
 * Varsayılan sağlayıcı LM Studio üzerinde barındırılan Qwen 3.5 9B'dir.
 *
 * Bu sunucu, akıl yürütmeyi AYRI bir alanda döndürür: `reasoning_content`
 * (streamde `delta.reasoning_content`). Yalnızca `content` okunduğu için
 * düşünme çıktısı kullanıcıya hiç sızmaz; eski `<think>` etiketli modeller
 * için ayıklama yine de yedek olarak duruyor.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;

  get enabled(): boolean {
    return Boolean(config.ai.baseUrl);
  }

  private models(): string[] {
    return [config.ai.model, ...config.ai.fallbackModels];
  }

  /**
   * Tüm AI çağrıları tek kuyruktan geçer: kendi sunucumuzda tek model
   * yüklü olduğu için eşzamanlı istekler birbirini yavaşlatır. Bulut
   * sağlayıcılarındaki kota koruması için araya bekleme konulabilir
   * (AI_REQUEST_INTERVAL_MS), yerelde varsayılan 0'dır.
   */
  private schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const wait = this.lastRequestAt + config.ai.requestIntervalMs - Date.now();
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
    signal: AbortSignal,
  ): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    // Yerel LM Studio anahtar istemez; bulut sağlayıcı için tanımlıysa gönderilir.
    if (config.ai.apiKey) headers.Authorization = `Bearer ${config.ai.apiKey}`;
    return fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        max_tokens: config.ai.maxTokens,
        temperature: config.ai.temperature,
        stream,
        // Düşünmeyi kapatır; aksi halde model bütçeyi akıl yürütmeye harcayıp
        // boş içerik dönebiliyor (bkz. config.ai.reasoningEffort).
        ...(config.ai.reasoningEffort
          ? { reasoning_effort: config.ai.reasoningEffort }
          : {}),
      }),
      signal,
    });
  }

  /** İstek başına zaman aşımı: takılan bir çağrı kuyruğu kilitlemesin. */
  private async withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.ai.timeoutMs);
    try {
      return await fn(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  private async withRetries<T>(fn: (model: string) => Promise<T | 'RETRY'>): Promise<T> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('AI servisi yapılandırılmamış (AI_BASE_URL boş).');
    }
    for (const model of this.models()) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await fn(model);
        if (result !== 'RETRY') return result;
        const backoff = 1500 * 2 ** attempt;
        this.logger.warn(
          `AI (${model}) yanıt vermedi — ${backoff}ms bekleniyor (deneme ${attempt + 1})`,
        );
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
    throw new ServiceUnavailableException(
      'AI servisi şu anda yanıt veremiyor. Lütfen tekrar deneyin.',
    );
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    return this.schedule(() =>
      this.withRetries<string>(async (model) => {
        try {
          return await this.withTimeout(async (signal) => {
            const res = await this.request(messages, false, model, signal);
            if (res.status === 429 || res.status >= 500) return 'RETRY' as const;
            if (!res.ok) {
              const body = await res.text();
              this.logger.error(`AI hata ${res.status}: ${body.slice(0, 300)}`);
              return 'RETRY' as const;
            }
            const data = (await res.json()) as {
              choices: Array<{ message: { content: string | null }; finish_reason?: string }>;
            };
            // reasoning_content bilinçli olarak okunmaz.
            const text = this.stripReasoning(data.choices[0]?.message.content ?? '');
            if (!text) {
              // Bütçe akıl yürütmeye harcanmış olabilir: sessizce boş dönmek
              // yerine yeniden dene, tükenirse çağıran net bir hata alsın.
              this.logger.warn(
                `AI boş içerik döndü (model=${model}, finish=${
                  data.choices[0]?.finish_reason ?? '?'
                }). AI_REASONING_EFFORT/AI_MAX_TOKENS ayarlarını kontrol edin.`,
              );
              return 'RETRY' as const;
            }
            return text;
          });
        } catch (e) {
          this.logger.error(`AI isteği başarısız: ${e instanceof Error ? e.message : e}`);
          return 'RETRY';
        }
      }),
    );
  }

  /**
   * İçerik parçalarını akıtır. Düşünme parçaları (`delta.reasoning_content`)
   * atlanır; bu nedenle model düşünürken akış sessiz kalır, cevaba geçince
   * yazmaya başlar.
   */
  async streamTo(messages: ChatMessage[], onChunk: (text: string) => void): Promise<void> {
    await this.schedule(() =>
      this.withRetries<boolean>(async (model) => {
        try {
          return await this.withTimeout(async (signal) => {
            const res = await this.request(messages, true, model, signal);
            if (res.status === 429 || res.status >= 500) return 'RETRY' as const;
            if (!res.ok || !res.body) return 'RETRY' as const;

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let inThink = false;
            let emitted = 0;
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
                  // Yedek: düşünmeyi metin içinde <think> ile veren modeller.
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
                  if (delta) {
                    emitted += 1;
                    onChunk(delta);
                  }
                } catch {
                  // partial JSON line; ignored
                }
              }
            }
            if (emitted === 0) {
              // Hiç içerik gelmedi (muhtemelen tüm bütçe akıl yürütmede).
              // Kısmî çıktı yazılmadığı için tekrar denemek güvenli.
              this.logger.warn(`AI akışı içerik üretmedi (model=${model}).`);
              return 'RETRY' as const;
            }
            return true;
          });
        } catch (e) {
          this.logger.error(`AI akışı başarısız: ${e instanceof Error ? e.message : e}`);
          return 'RETRY';
        }
      }),
    );
  }

  private stripReasoning(text: string): string {
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  }
}
