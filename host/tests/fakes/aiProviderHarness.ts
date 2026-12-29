/**
 * Wiring for the BYOK runtime/admin tests: in-memory repositories, fake keyed
 * adapters (no network), a real AES-GCM sealer over a random test keyring,
 * the ActiveLlmResolver and the AiProviderAdminService, with an injectable
 * clock. Keys here are random or obviously fake; nothing real.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { ManagedLlmProviderName } from '../../src/domain/analytics/llmProviders.js';
import type { Principal } from '../../src/domain/entities/principal.js';
import type { CredentialBinding, ICredentialSealer } from '../../src/domain/interfaces/ICredentialSealer.js';
import type { LoggerPort } from '../../src/application/ports/logger.port.js';
import { ActiveLlmResolver } from '../../src/application/services/activeLlmResolver.js';
import { AiProviderAdminService } from '../../src/application/services/aiProviderAdmin.service.js';
import { LocalRuleLLMAdapter } from '../../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { REGISTRY_ENTRIES } from '../../src/infrastructure/llm/providers/providerRegistry.js';
import { keyringFromEnvValue, type CredentialKeyring } from '../../src/infrastructure/security/credentialKeyring.js';
import { createCredentialSealer } from '../../src/infrastructure/security/credentialSealer.js';
import { silentLogger } from '../helpers.js';
import { fakeAdapters, type FakeAdapters } from './fakeProviderAdapters.js';
import { InMemoryAdminAuditRepository, InMemoryLlmProviderConfigRepository } from './inMemoryLlmProviderStores.js';
import type { AiProviderAdapters } from '../../src/application/ports/aiProviders.port.js';

/** A distinctive fake key, with the characters the injection guard must let through. */
export const TEST_KEY = "sk-DMTEST-9f2c--it's-not-real-Zq7w";
export const OTHER_KEY = 'sk-DMTEST-second-key-4b1e';
export const LOCAL_RULE_MODEL_ID = 'baseline-keyword-router-v1';

export const ADMIN: Principal = { userId: '0b7c1f9e-2a43-4d5b-9c61-3e8f0a1b2c3d', role: 'ADMIN' };
export const ANALYST: Principal = { userId: '1c8d2a0f-3b54-4e6c-8d72-4f9a1b2c3d4e', role: 'DATA_ANALYST' };
export const VIEWER: Principal = { userId: '2d9e3b1a-4c65-4f7d-9e83-5a0b2c3d4e5f', role: 'VIEWER' };

export const b64Key = (): string => randomBytes(32).toString('base64');
export const keyringOf = (spec: string): CredentialKeyring => keyringFromEnvValue(spec);
export const newKeyring = (version = 'v1'): CredentialKeyring => keyringOf(`${version}:${b64Key()}`);

/** A sealer that records every binding it opens with. */
export function recordingSealer(keyring: CredentialKeyring): ICredentialSealer & { readonly opened: CredentialBinding[] } {
  const inner = createCredentialSealer(keyring);
  const opened: CredentialBinding[] = [];
  return {
    opened,
    seal: (plaintext, binding) => inner.seal(plaintext, binding),
    open: (sealed, binding) => {
      opened.push({ ...binding });
      return inner.open(sealed, binding);
    },
  };
}

export class Clock {
  t = 1_000_000;
  readonly now = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

export interface HarnessOptions {
  /** config.llm.gatewayAllowedHosts; default the built-ins. */
  readonly gatewayAllowedHosts?: readonly string[];
  /** null: no LLM_CREDENTIALS_KEYS (storage not configured). Default: a fresh v1 keyring. */
  readonly keyring?: CredentialKeyring | null;
  readonly repository?: InMemoryLlmProviderConfigRepository;
  readonly audit?: InMemoryAdminAuditRepository;
  readonly adapters?: { adapters: AiProviderAdapters; fakes: FakeAdapters };
  readonly cacheMs?: number;
  readonly clock?: Clock;
  readonly logger?: LoggerPort;
  readonly auditStrict?: boolean;
}

export function harness(options: HarnessOptions = {}) {
  const audit = options.audit ?? new InMemoryAdminAuditRepository();
  const repository = options.repository ?? new InMemoryLlmProviderConfigRepository(audit);
  const { adapters, fakes } = options.adapters ?? fakeAdapters();
  const keyring = options.keyring === undefined ? newKeyring() : options.keyring;
  const sealer = keyring ? recordingSealer(keyring) : undefined;
  const clock = options.clock ?? new Clock();
  const logger = options.logger ?? silentLogger();
  const environment = new LocalRuleLLMAdapter();
  const resolver = new ActiveLlmResolver({
    repository,
    ...(sealer ? { sealer } : {}),
    adapters,
    environment,
    timeoutMs: 5_000,
    logger,
    cacheMs: options.cacheMs ?? 1_000,
    now: clock.now,
  });
  const service = new AiProviderAdminService({
    repository,
    audit,
    ...(sealer ? { sealer } : {}),
    adapters,
    registry: REGISTRY_ENTRIES,
    resolver,
    logger,
    llmTimeoutMs: 5_000,
    auditStrict: options.auditStrict ?? false,
    checkTimeoutMs: 2_000,
    ...(options.gatewayAllowedHosts ? { gatewayAllowedHosts: options.gatewayAllowedHosts } : {}),
  });
  const ctx = { traceId: 'trace-ai-test' };

  /** Stores a configuration directly (as a create would), optionally sealed by another sealer or for another binding. */
  async function seed(
    provider: ManagedLlmProviderName,
    modelId: string,
    apiKey: string | undefined,
    opts: { readonly sealWith?: ICredentialSealer; readonly bindAs?: CredentialBinding; readonly activate?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    const by = opts.sealWith ?? sealer;
    if (apiKey !== undefined && !by) throw new Error('seed needs a sealer for a keyed provider');
    const sealedKey = apiKey === undefined ? null : (by as ICredentialSealer).seal(apiKey, opts.bindAs ?? { configId: id, provider });
    const created = await repository.create({ id, provider, modelId, sealedKey, actorId: ADMIN.userId });
    if (created.outcome !== 'created') throw new Error(`seed ${provider}: ${created.outcome}`);
    if (opts.activate) await repository.activate({ configId: id, actorId: ADMIN.userId, traceId: 'trace-seed' });
    return id;
  }

  return { audit, repository, adapters, fakes, keyring, sealer, clock, logger, environment, resolver, service, ctx, seed };
}

export type Harness = ReturnType<typeof harness>;
