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
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 16000,
          // stable prefix (tools → system) is cached; the conversation is appended after it
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          tools: req.tools,
          messages: req.messages,
          // chat with tools: medium effort is enough (Claude Opus 5.5 default, set explicitly)
          output_config: { effort: 'medium' },
          // server-side fallback if the model declines for policy reasons
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal },
      );
      stream.on('text', (t) => onText(t));
      return stream.finalMessage();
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
