/**
 * The offline rule engine as a managed provider. No key, no network, no
 * model: one fixed "model" id, an inference test that only proves the engine
 * is present, and LocalRuleLLMAdapter as the service.
 */
import type { ILLMService } from '../../../domain/interfaces/ILLMService.js';
import { LOCAL_RULE_MODEL } from '../llmProviderPresets.js';
import { LocalRuleLLMAdapter } from '../LocalRuleLLMAdapter.js';
import {
  throwIfCallerAborted,
  type InferenceProbeResult,
  type ProviderAdapter,
  type ProviderCallOptions,
  type ProviderCheckResult,
  type ProviderServiceOptions,
} from './providerAdapter.js';

export const LOCAL_RULE_MODEL_LABEL = 'Keyword router (offline)';

export class LocalRuleProvider implements ProviderAdapter {
  readonly id = 'local-rule' as const;
  readonly label = 'Offline rule engine (not a language model)';
  readonly requiresKey = false;

  constructor(private readonly now: () => number = Date.now) {}

  async listModels(_apiKey: string | undefined, opts: ProviderCallOptions): Promise<ProviderCheckResult> {
    throwIfCallerAborted(opts.signal);
    return { status: 'ok', models: [{ id: LOCAL_RULE_MODEL, label: LOCAL_RULE_MODEL_LABEL }] };
  }

  async testInference(_apiKey: string | undefined, modelId: string, opts: ProviderCallOptions): Promise<InferenceProbeResult> {
    throwIfCallerAborted(opts.signal);
    const started = this.now();
    if (modelId !== LOCAL_RULE_MODEL) return { status: 'model_unavailable', modelId, latencyMs: 0 };
    // Building the engine is the whole "inference": it has no remote dependency.
    new LocalRuleLLMAdapter();
    return { status: 'ok', modelId: LOCAL_RULE_MODEL, latencyMs: Math.max(0, this.now() - started) };
  }

  createService(_apiKey: string | undefined, modelId: string, _options: ProviderServiceOptions): ILLMService {
    if (modelId !== LOCAL_RULE_MODEL) throw new RangeError(`The offline rule engine has one model: ${LOCAL_RULE_MODEL}`);
    return new LocalRuleLLMAdapter();
  }
}
