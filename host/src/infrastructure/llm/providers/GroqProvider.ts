/**
 * Groq: OpenAI-compatible Chat Completions at https://api.groq.com/openai/v1.
 * Bearer key; `max_completion_tokens`; temperature 0.
 *
 * Model list heuristic: models marked `active: false` are dropped, and so are
 * ids containing whisper (speech-to-text), tts / orpheus (text-to-speech) or
 * guard (Llama Guard / Prompt Guard safety classifiers).
 */
import type { OpenAICompatibleRequestProfile } from '../OpenAICompatibleLLMAdapter.js';
import { OpenAICompatibleProvider, type OpenAIStyleModel } from './openAICompatibleProvider.js';

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

const NON_CHAT = /whisper|tts|orpheus|guard/i;

export class GroqProvider extends OpenAICompatibleProvider {
  readonly id = 'groq' as const;
  readonly label = 'Groq';
  protected readonly baseUrl = GROQ_BASE_URL;
  protected readonly requestProfile: OpenAICompatibleRequestProfile = Object.freeze({
    maxTokensField: 'max_completion_tokens',
    temperature: 0,
  });

  protected isChatModel(model: OpenAIStyleModel): boolean {
    return !NON_CHAT.test(model.id);
  }
}
