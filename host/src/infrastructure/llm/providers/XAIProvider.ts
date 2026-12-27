/**
 * xAI (Grok): OpenAI-compatible Chat Completions at https://api.x.ai/v1.
 * Bearer key; `max_tokens`; temperature 0; tools with tool_choice "auto".
 *
 * Model list heuristic: GET /v1/models also returns image and video
 * generation models; ids containing "image", "imagine", "video" or "embed"
 * are dropped. Everything else is offered.
 */
import type { OpenAICompatibleRequestProfile } from '../OpenAICompatibleLLMAdapter.js';
import { OpenAICompatibleProvider, type OpenAIStyleModel } from './openAICompatibleProvider.js';

export const XAI_BASE_URL = 'https://api.x.ai/v1';

const NON_CHAT = /image|imagine|video|embed/i;

export class XAIProvider extends OpenAICompatibleProvider {
  readonly id = 'xai' as const;
  readonly label = 'xAI (Grok)';
  protected readonly baseUrl = XAI_BASE_URL;
  protected readonly requestProfile: OpenAICompatibleRequestProfile = Object.freeze({
    maxTokensField: 'max_tokens',
    temperature: 0,
  });

  protected isChatModel(model: OpenAIStyleModel): boolean {
    return !NON_CHAT.test(model.id);
  }
}
