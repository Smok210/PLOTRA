/**
 * PLOTRA Agent – model access.
 * One model turn = one streamed Messages request; the loop (tools, approvals) lives in agent.ts.
 * The API key comes only from the config (env / .env.local in the repo root) and is never logged or returned.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, BetaMessageParam, BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';

export interface LLMRequest {
  system: string;
  tools: BetaTool[];
  messages: BetaMessageParam[];
}

export interface AgentLLM {
  /** Run one model turn; text deltas are passed to `onText` while streaming. */
  turn(req: LLMRequest, onText: (text: string) => void, signal?: AbortSignal): Promise<BetaMessage>;
}

export function claudeLLM(apiKey: string, model: string): AgentLLM {
  const client = new Anthropic({ apiKey });
  return {
    async turn(req, onText, signal) {
      // server-side fallback on a policy decline – Opus/Sonnet only (Haiku has none)
      const fallback = /^claude-(opus|sonnet|fable)-/.test(model);
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 16000,
          // stable prefix (tools → system) is cached explicitly …
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          // … and the growing conversation automatically (last block): each step reads the history from the cache
          cache_control: { type: 'ephemeral' },
          tools: req.tools,
          messages: req.messages,
          // chat with tools: medium effort is enough
          output_config: { effort: 'medium' },
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal },
      );
      stream.on('text', (t) => onText(t));
      const msg = await stream.finalMessage();
      // Token-Verbrauch je Schritt (ohne Inhalte) – Grundlage für Kostenvergleiche
      const u = msg.usage;
      console.log(`[agent] ${msg.model} in=${u.input_tokens} cacheRead=${u.cache_read_input_tokens ?? 0} cacheWrite=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`);
      return msg;
    },
  };
}

/** User-facing message for an error of the Claude API (English source text, translated in the web app). */
export function llmErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'The Claude API key is invalid or not authorised.';
  if (err instanceof Anthropic.RateLimitError) return 'Claude is busy right now. Please try again in a moment.';
  if (err instanceof Anthropic.APIConnectionError) return 'Claude could not be reached. Please check the internet connection.';
  if (err instanceof Anthropic.InternalServerError) return 'Claude is temporarily unavailable. Please try again.';
  return 'The assistant could not answer. Please try again.';
}
