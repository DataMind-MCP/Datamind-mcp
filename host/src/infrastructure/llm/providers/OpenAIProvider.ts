/**
 * OpenAI: Chat Completions at https://api.openai.com/v1. Bearer key;
 * `max_completion_tokens`; no temperature and no reasoning_effort (reasoning
 * models reject a temperature, and non-reasoning models reject
 * reasoning_effort, so neither is sent for an admin-chosen model).
 *
 * Model list heuristic: GET /v1/models lists every model the key can use,
 * including ones that cannot serve chat. Ids are dropped when they contain a
 * non-chat family name: embedding, whisper, tts, dall-e, moderation, image,
 * audio, realtime, transcribe, search, or are the legacy completion-only
 * babbage / davinci models. This is a name heuristic; the explicit inference
 * test is the real proof that a model works.
 */
import type { OpenAICompatibleRequestProfile } from '../OpenAICompatibleLLMAdapter.js';
import { OpenAICompatibleProvider, type OpenAIStyleModel } from './openAICompatibleProvider.js';

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export const OPENAI_NON_CHAT_MODEL =
  /embedding|whisper|tts|dall-e|moderation|image|audio|realtime|transcribe|search|^babbage|^davinci/i;

export class OpenAIProvider extends OpenAICompatibleProvider {
  readonly id = 'openai' as const;
  readonly label = 'OpenAI';
  protected readonly baseUrl = OPENAI_BASE_URL;
  protected readonly requestProfile: OpenAICompatibleRequestProfile = Object.freeze({
    maxTokensField: 'max_completion_tokens',
  });

  protected isChatModel(model: OpenAIStyleModel): boolean {
    return !OPENAI_NON_CHAT_MODEL.test(model.id);
  }
}
