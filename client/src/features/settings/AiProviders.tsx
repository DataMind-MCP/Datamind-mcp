import type { UseMutationResult } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { isApiError } from '../../api/errors';
import { useAiProviderMutations, useAiProviders } from '../../api/queries';
import {
  type ProviderEndpoint,
  keyedManagedProviderSchema,
  type AiProvidersData,
  type InferenceTestData,
  type ManagedProvider,
  type ProviderConfigSummary,
  type ProviderModelsData,
} from '../../api/schemas/aiProviders';
import { DataTable, type Column } from '../../components/data/DataTable';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { useToast } from '../../components/toast/Toast';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { formatCount, formatDuration, formatTimestamp } from '../../lib/format';
import { llmProviderLabel, providerStatusLabel } from '../../lib/labels';
import { providerErrorMessage } from './adminErrors';

/** The offline rule engine's only model id (REST 1.1.0 `admin.aiProviders.create`). */
const LOCAL_RULE_MODEL = 'baseline-keyword-router-v1';
const KEY_MAX = 512;

type ModelInfo = ProviderModelsData['models'][number];

export const STORAGE_NOT_CONFIGURED =
  'Saving API keys is disabled: the Host has no encryption key (LLM_CREDENTIALS_KEYS). The environment provider keeps working.';

type Action =
  | { readonly kind: 'add' }
  | { readonly kind: 'model'; readonly config: ProviderConfigSummary }
  | { readonly kind: 'key'; readonly config: ProviderConfigSummary }
  | { readonly kind: 'inference'; readonly config: ProviderConfigSummary }
  | { readonly kind: 'activate'; readonly config: ProviderConfigSummary }
  | { readonly kind: 'disable'; readonly config: ProviderConfigSummary }
  | { readonly kind: 'remove'; readonly config: ProviderConfigSummary };

/**
 * Runs a mutation whose variables hold an API key. The error is copied to
 * component state and the mutation is reset once it settles, so (with
 * `gcTime: 0`) the variables leave the TanStack mutation cache at once.
 */
function useKeyedCall<R, V>(mutation: UseMutationResult<R, Error, V>) {
  const [error, setError] = useState<unknown>(null);
  const run = async (variables: V): Promise<R | undefined> => {
    setError(null);
    try {
      return await mutation.mutateAsync(variables);
    } catch (caught) {
      setError(caught);
      return undefined;
    } finally {
      mutation.reset();
    }
  };
  return { run, error, pending: mutation.isPending };
}

const keyedProvider = (provider: string) => {
  const parsed = keyedManagedProviderSchema.safeParse(provider);
  return parsed.success ? parsed.data : null;
};

const labelOf = (data: AiProvidersData, provider: string) =>
  data.registry.find((entry) => entry.provider === provider)?.label ?? llmProviderLabel(provider);

const costNoteOf = (data: AiProvidersData, config: ProviderConfigSummary) =>
  data.registry.find((entry) => entry.provider === config.provider)?.inferenceTestCostNote ??
  `Sends one short prompt to ${config.label}. The provider may charge for it.`;

const modelOptions = (models: readonly ModelInfo[]) =>
  models.map((m) => ({ value: m.id, label: m.label ? `${m.label} (${m.id})` : m.id }));

/** Safe error text plus the reference id; never server text. */
function ErrorNotice({ error, extra }: { readonly error: unknown; readonly extra?: string }) {
  if (!error) return null;
  const traceId = isApiError(error) ? error.traceId : undefined;
  return (
    <div role="alert" className="mt-3 flex items-start gap-2 text-body-sm text-danger">
      <Icon name="error" size={16} className="mt-0.5 shrink-0" />
      <div>
        <p>{providerErrorMessage(error)}</p>
        {extra ? <p className="mt-1 text-fg">{extra}</p> : null}
        {traceId ? (
          <p className="mt-1 font-mono text-mono-label text-fg-muted">Reference: {traceId}</p>
        ) : null}
      </div>
    </div>
  );
}

function CheckNotice({ status }: { readonly status: ProviderModelsData['status'] }) {
  if (status === 'ok') return null;
  return (
    <p role="alert" className="flex items-start gap-2 text-body-sm text-danger">
      <Icon name="error" size={16} className="mt-0.5 shrink-0" />
      {`${providerStatusLabel(status)}. The provider did not confirm this key; nothing was saved.`}
    </p>
  );
}

function StorageBanner() {
  return (
    <p
      role="note"
      className="mb-4 flex items-start gap-2 rounded-md border border-warning bg-warning-surface px-3 py-2 text-body-sm text-warning"
    >
      <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
      {STORAGE_NOT_CONFIGURED}
    </p>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2">
      <dt className="text-body-md text-fg-muted">{label}</dt>
      <dd className="text-right text-body-md break-all text-fg">{children}</dd>
    </div>
  );
}

function ActiveProvider({ data }: { readonly data: AiProvidersData }) {
  const { active } = data;
  return (
    <Card level={3} title="Active provider" className="mb-4 bg-canvas">
      <dl className="divide-y divide-line">
        <Row label="Provider">{labelOf(data, active.provider)}</Row>
        <Row label="Model">
          <span className="font-mono text-mono-code">{active.modelId}</span>
        </Row>
        <Row label="Source">
          {active.source === 'admin'
            ? 'Configured by an administrator'
            : 'From the server environment'}
        </Row>
        <Row label="Activated">
          {active.activatedAt ? formatTimestamp(active.activatedAt) : 'At Host start-up'}
        </Row>
      </dl>
    </Card>
  );
}

function AddProviderDialog({
  data,
  onClose,
}: {
  readonly data: AiProvidersData;
  readonly onClose: () => void;
}) {
  const { testCandidate, createConfig } = useAiProviderMutations();
  const check = useKeyedCall(testCandidate);
  const save = useKeyedCall(createConfig);
  const toast = useToast();
  const configured = new Set<string>(data.configs.map((c) => c.provider));
  const [provider, setProvider] = useState<ManagedProvider | undefined>(
    data.registry.find((entry) => !configured.has(entry.provider))?.provider,
  );
  // The key lives only here (component memory) until the dialog closes.
  const [apiKey, setApiKey] = useState('');
  const [keyError, setKeyError] = useState<string | undefined>();
  const [checked, setChecked] = useState<ProviderModelsData | null>(null);
  const [modelId, setModelId] = useState('');
  // Anthropic only: an Anthropic-format gateway (for example FableAI) instead of api.anthropic.com.
  const [gateway, setGateway] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [authScheme, setAuthScheme] = useState<ProviderEndpoint['authScheme']>('bearer');
  const endpoint: ProviderEndpoint | undefined =
    provider === 'anthropic' && gateway ? { baseUrl: baseUrl.trim(), authScheme } : undefined;
  const entry = data.registry.find((r) => r.provider === provider);
  const keyed = entry?.requiresKey ?? true;
  const blocked = keyed && data.storage !== 'ready';
  const models: readonly ModelInfo[] = keyed
    ? checked?.status === 'ok'
      ? checked.models
      : []
    : [{ id: LOCAL_RULE_MODEL }];

  const close = () => {
    setApiKey('');
    setChecked(null);
    onClose();
  };

  const resetCheck = () => {
    setChecked(null);
    setModelId('');
  };

  const onCheck = async () => {
    const id = provider ? keyedProvider(provider) : null;
    if (!id) return;
    const key = apiKey.trim();
    if (key.length === 0) {
      setKeyError('Enter the API key.');
      return;
    }
    setKeyError(undefined);
    const result = await check.run({
      provider: id,
      apiKey: key,
      ...(endpoint ? { endpoint } : {}),
    });
    if (!result) return;
    setChecked(result);
    setModelId(result.status === 'ok' ? (result.models[0]?.id ?? '') : '');
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!provider || blocked) return;
    const saved = await save.run(
      keyed
        ? { provider, apiKey: apiKey.trim(), modelId, ...(endpoint ? { endpoint } : {}) }
        : { provider, modelId: LOCAL_RULE_MODEL },
    );
    // The key is cleared after every save attempt; a retry needs a new check.
    setApiKey('');
    resetCheck();
    if (!saved) return;
    toast.notify({
      tone: 'success',
      title: 'AI provider saved',
      message: `${saved.label} · ${saved.modelId}. Activate it to use it for new questions.`,
    });
    close();
  };

  const canSave =
    provider !== undefined &&
    !blocked &&
    (keyed ? checked?.status === 'ok' && modelId.length > 0 : true);

  return (
    <Dialog
      open
      title="Add AI provider"
      description="The key is sent to the Host, checked with the provider's model list (no prompt is sent), encrypted and never shown again."
      onClose={close}
    >
      <form
        noValidate
        aria-label="Add AI provider"
        className="flex flex-col gap-4"
        onSubmit={(event) => void onSubmit(event)}
      >
        <SelectField
          label="Provider"
          value={provider ?? ''}
          options={data.registry.map((r) => ({
            value: r.provider,
            label: configured.has(r.provider) ? `${r.label} (already configured)` : r.label,
            disabled: configured.has(r.provider),
          }))}
          onChange={(e) => {
            const next = data.registry.find((r) => r.provider === e.target.value);
            setProvider(next?.provider);
            setApiKey('');
            setKeyError(undefined);
            setGateway(false);
            resetCheck();
          }}
        />
        {blocked ? <StorageBanner /> : null}
        {provider === 'anthropic' ? (
          <fieldset className="flex flex-col gap-3 rounded-lg border border-line p-3">
            <legend className="px-1 text-body-sm text-fg-muted">Endpoint</legend>
            <label className="flex items-center gap-2 text-body-md text-fg">
              <input
                type="checkbox"
                checked={gateway}
                onChange={(e) => {
                  setGateway(e.target.checked);
                  resetCheck();
                }}
              />
              Use an Anthropic-compatible gateway instead of api.anthropic.com
            </label>
            {gateway ? (
              <>
                <TextField
                  label="Gateway base URL"
                  hint="The https address without /v1, for example https://api.fableaiapi.com. DataMind calls /v1/messages and /v1/models on it."
                  value={baseUrl}
                  maxLength={200}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
                    resetCheck();
                  }}
                />
                <SelectField
                  label="Authentication header"
                  value={authScheme}
                  options={[
                    { value: 'bearer', label: 'Authorization: Bearer' },
                    { value: 'x-api-key', label: 'x-api-key' },
                  ]}
                  onChange={(e) => {
                    setAuthScheme(e.target.value === 'x-api-key' ? 'x-api-key' : 'bearer');
                    resetCheck();
                  }}
                />
              </>
            ) : null}
          </fieldset>
        ) : null}
        {keyed ? (
          <>
            <TextField
              label="API key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              maxLength={KEY_MAX}
              disabled={blocked}
              error={keyError}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (checked) resetCheck();
              }}
            />
            <div>
              <Button
                loading={check.pending}
                disabled={blocked || !provider}
                icon={<Icon name="refresh" size={16} />}
                onClick={() => void onCheck()}
              >
                Check key and load models
              </Button>
            </div>
            {checked ? <CheckNotice status={checked.status} /> : null}
            <ErrorNotice error={check.error} />
            {checked?.status === 'ok' ? (
              models.length > 0 ? (
                <SelectField
                  label="Model"
                  value={modelId}
                  options={modelOptions(models)}
                  onChange={(e) => {
                    setModelId(e.target.value);
                  }}
                />
              ) : (
                <p className="text-body-sm text-fg-muted">
                  The provider listed no models for this key.
                </p>
              )
            ) : null}
          </>
        ) : (
          <p className="text-body-sm text-fg-muted">
            {`No API key needed. Model: ${LOCAL_RULE_MODEL}. It answers with fixed rules, not a language model.`}
          </p>
        )}
        <ErrorNotice error={save.error} />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.pending} disabled={!canSave}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ReplaceKeyDialog({
  config,
  storageReady,
  onClose,
}: {
  readonly config: ProviderConfigSummary;
  readonly storageReady: boolean;
  readonly onClose: () => void;
}) {
  const { updateConfig } = useAiProviderMutations();
  const update = useKeyedCall(updateConfig);
  const toast = useToast();
  const [apiKey, setApiKey] = useState('');
  const [keyError, setKeyError] = useState<string | undefined>();

  const close = () => {
    setApiKey('');
    onClose();
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const key = apiKey.trim();
    if (key.length === 0) {
      setKeyError('Enter the new API key.');
      return;
    }
    setKeyError(undefined);
    const saved = await update.run({ configId: config.id, body: { apiKey: key } });
    setApiKey('');
    if (!saved) return;
    toast.notify({
      tone: 'success',
      title: 'API key replaced',
      message: config.active
        ? `${saved.label}: activate it again to use the new key.`
        : `${saved.label}: the new key was checked and saved.`,
    });
    close();
  };

  return (
    <Dialog
      open
      title={`Replace the key of ${config.label}`}
      description="The new key is checked with the provider's model list before it replaces the old one. A rejected key changes nothing."
      onClose={close}
    >
      <form
        noValidate
        aria-label="Replace API key"
        className="flex flex-col gap-4"
        onSubmit={(event) => void onSubmit(event)}
      >
        {!storageReady ? <StorageBanner /> : null}
        {config.active ? (
          <p role="note" className="text-body-sm text-fg-muted">
            This provider is active. Questions keep using the current key until you activate it
            again.
          </p>
        ) : null}
        <TextField
          label="New API key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          maxLength={KEY_MAX}
          disabled={!storageReady}
          error={keyError}
          onChange={(e) => {
            setApiKey(e.target.value);
          }}
        />
        <ErrorNotice error={update.error} />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" loading={update.pending} disabled={!storageReady}>
            Replace key
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ChangeModelDialog({
  config,
  models,
  onModels,
  onClose,
}: {
  readonly config: ProviderConfigSummary;
  readonly models: readonly ModelInfo[] | undefined;
  readonly onModels: (configId: string, result: ProviderModelsData) => void;
  readonly onClose: () => void;
}) {
  const { refreshModels, updateConfig } = useAiProviderMutations();
  const toast = useToast();
  const [modelId, setModelId] = useState(config.modelId);
  const [status, setStatus] = useState<ProviderModelsData['status'] | null>(null);
  const options = modelOptions(
    models?.some((m) => m.id === config.modelId)
      ? models
      : [{ id: config.modelId }, ...(models ?? [])],
  );
  return (
    <Dialog
      open
      role="alertdialog"
      title={`Change the model of ${config.label}`}
      description={
        config.active
          ? 'The new model is checked first. Questions keep using the current model until you activate this provider again.'
          : 'The new model is checked with the provider before it is saved.'
      }
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={updateConfig.isPending}
            disabled={!models || modelId === config.modelId}
            onClick={() => {
              updateConfig.mutate(
                { configId: config.id, body: { modelId } },
                {
                  onSuccess: (saved) => {
                    toast.notify({
                      tone: 'success',
                      title: 'Model changed',
                      message: `${saved.label} · ${saved.modelId}`,
                    });
                    onClose();
                  },
                },
              );
            }}
          >
            Change model
          </Button>
        </>
      }
    >
      {models ? (
        <SelectField
          label="Model"
          value={modelId}
          options={options}
          onChange={(e) => {
            setModelId(e.target.value);
          }}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-body-sm text-fg-muted">
            Load the models this key can use (a model list request, no prompt).
          </p>
          <div>
            <Button
              loading={refreshModels.isPending}
              icon={<Icon name="refresh" size={16} />}
              onClick={() => {
                refreshModels.mutate(config.id, {
                  onSuccess: (result) => {
                    setStatus(result.status);
                    onModels(config.id, result);
                  },
                });
              }}
            >
              Load models
            </Button>
          </div>
        </div>
      )}
      {status && status !== 'ok' ? (
        <p role="alert" className="mt-3 text-body-sm text-danger">
          {`${providerStatusLabel(status)}. No models were loaded.`}
        </p>
      ) : null}
      <ErrorNotice error={refreshModels.error ?? updateConfig.error} />
    </Dialog>
  );
}

function InferenceDialog({
  data,
  config,
  onClose,
}: {
  readonly data: AiProvidersData;
  readonly config: ProviderConfigSummary;
  readonly onClose: () => void;
}) {
  const { inferenceTest } = useAiProviderMutations();
  const [result, setResult] = useState<InferenceTestData | null>(null);
  return (
    <Dialog
      open
      role="alertdialog"
      title={`Test inference with ${config.label}`}
      description={costNoteOf(data, config)}
      onClose={onClose}
      actions={
        result ? (
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              loading={inferenceTest.isPending}
              onClick={() => {
                inferenceTest.mutate(config.id, { onSuccess: setResult });
              }}
            >
              Send test prompt
            </Button>
          </>
        )
      }
    >
      <p className="text-body-sm text-fg-muted">
        {`Model ${config.modelId}, at most 16 output tokens. The reply text is not returned or stored.`}
      </p>
      {result ? (
        <dl
          aria-label="Inference test result"
          className="mt-3 divide-y divide-line rounded-md border border-line px-3"
        >
          <Row label="Result">
            <Badge tone={result.status === 'ok' ? 'success' : 'danger'}>
              {providerStatusLabel(result.status)}
            </Badge>
          </Row>
          <Row label="Model">
            <span className="font-mono text-mono-code">{result.modelId}</span>
          </Row>
          <Row label="Latency">{formatDuration(result.latencyMs)}</Row>
          {result.usage ? (
            <Row label="Tokens">
              {`${formatCount(result.usage.inputTokens)} in · ${formatCount(result.usage.outputTokens)} out`}
            </Row>
          ) : null}
        </dl>
      ) : null}
      <ErrorNotice error={inferenceTest.error} />
    </Dialog>
  );
}

function ActivateDialog({
  data,
  config,
  onClose,
}: {
  readonly data: AiProvidersData;
  readonly config: ProviderConfigSummary;
  readonly onClose: () => void;
}) {
  const { activate } = useAiProviderMutations();
  const toast = useToast();
  // Captured on open: the provider that stays active if activation fails.
  const [previous] = useState(
    () => `${labelOf(data, data.active.provider)} · ${data.active.modelId}`,
  );
  return (
    <Dialog
      open
      role="alertdialog"
      title={config.active ? `Activate ${config.label} again?` : `Activate ${config.label}?`}
      description={`New questions will use ${config.label} · ${config.modelId}. Questions already running keep their provider.`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={activate.isPending}
            onClick={() => {
              activate.mutate(config.id, {
                onSuccess: (next) => {
                  toast.notify({
                    tone: 'success',
                    title: 'AI provider activated',
                    message: `${labelOf(next, next.active.provider)} · ${next.active.modelId}`,
                  });
                  onClose();
                },
              });
            }}
          >
            Activate
          </Button>
        </>
      }
    >
      <p className="text-body-sm text-fg-muted">
        The Host checks the key and the model with the provider first (no prompt is sent).
      </p>
      <ErrorNotice
        error={activate.error}
        extra={`The previous provider is still active: ${previous}.`}
      />
    </Dialog>
  );
}

function ConfirmDialog({
  config,
  kind,
  onClose,
}: {
  readonly config: ProviderConfigSummary;
  readonly kind: 'disable' | 'remove';
  readonly onClose: () => void;
}) {
  const { disable, remove } = useAiProviderMutations();
  const toast = useToast();
  const mutation = kind === 'disable' ? disable : remove;
  return (
    <Dialog
      open
      role="alertdialog"
      title={kind === 'disable' ? `Disable ${config.label}?` : `Remove ${config.label}?`}
      description={
        kind === 'disable'
          ? 'The configuration stays saved and can be enabled again. A disabled provider cannot be activated.'
          : 'The saved configuration and its encrypted key are deleted from the Host. This cannot be undone.'
      }
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            loading={mutation.isPending}
            onClick={() => {
              const onSuccess = () => {
                toast.notify({
                  tone: 'success',
                  title: kind === 'disable' ? 'AI provider disabled' : 'AI provider removed',
                  message: config.label,
                });
                onClose();
              };
              if (kind === 'disable') disable.mutate(config.id, { onSuccess });
              else remove.mutate(config.id, { onSuccess });
            }}
          >
            {kind === 'disable' ? 'Disable' : 'Remove'}
          </Button>
        </>
      }
    >
      <ErrorNotice error={mutation.error} />
    </Dialog>
  );
}

const checkText = (status: string | null, at: string | null, never: string) =>
  status ? `${providerStatusLabel(status)} · ${formatTimestamp(at)}` : never;

/**
 * Settings → AI providers (REST 1.1.0 `admin.aiProviders.*`, ADMIN only; the
 * caller renders it for ADMIN and the Host refuses every other role). Opening
 * it reads the list only. Provider calls (key check, model list, inference
 * test, activation) happen on an explicit action; the inference test and the
 * state changes sit behind confirmation dialogs. API keys exist only in a
 * dialog's memory until the request settles and are never displayed.
 */
export function AiProviders() {
  const list = useAiProviders();
  const { refreshModels, enable } = useAiProviderMutations();
  const toast = useToast();
  const [action, setAction] = useState<Action | null>(null);
  const [models, setModels] = useState<ReadonlyMap<string, readonly ModelInfo[]>>(new Map());
  const data = list.data;
  const close = () => {
    setAction(null);
  };
  const storeModels = (configId: string, result: ProviderModelsData) => {
    if (result.status !== 'ok') return;
    setModels((all) => new Map(all).set(configId, result.models));
  };
  const failed = (title: string, error: unknown) => {
    toast.notify({
      tone: 'danger',
      title,
      message: providerErrorMessage(error),
      ...(isApiError(error) && error.traceId ? { referenceId: error.traceId } : {}),
    });
  };

  const columns: readonly Column<ProviderConfigSummary>[] = [
    {
      id: 'provider',
      header: 'Provider',
      cell: (c) => (
        <span className="flex flex-wrap items-center gap-2">
          <span>{c.label}</span>
          {c.active ? <Badge tone="success">Active</Badge> : null}
        </span>
      ),
    },
    {
      id: 'model',
      header: 'Model',
      mono: true,
      cell: (c) => <span className="break-all">{c.modelId}</span>,
    },
    { id: 'key', header: 'Key saved', cell: (c) => (c.keyConfigured ? 'Yes' : 'No') },
    {
      id: 'enabled',
      header: 'Enabled',
      cell: (c) => (c.enabled ? 'Yes' : <Badge tone="warning">Disabled</Badge>),
    },
    {
      id: 'validation',
      header: 'Last check',
      cell: (c) => checkText(c.lastValidationStatus, c.lastValidatedAt, 'Not checked'),
      hideBelow: 'md',
    },
    {
      id: 'inference',
      header: 'Last inference test',
      cell: (c) => checkText(c.lastInferenceStatus, c.lastInferenceTestAt, 'Never'),
      hideBelow: 'lg',
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: (c) => {
        const keyed = c.provider !== 'local-rule';
        const busy = refreshModels.isPending && refreshModels.variables === c.id;
        return (
          <span className="flex flex-wrap gap-2">
            {keyed ? (
              <>
                <Button
                  size="sm"
                  aria-label={`Refresh models: ${c.label}`}
                  loading={busy}
                  onClick={() => {
                    refreshModels.mutate(c.id, {
                      onSuccess: (result) => {
                        storeModels(c.id, result);
                        toast.notify(
                          result.status === 'ok'
                            ? {
                                tone: 'success',
                                title: 'Models loaded',
                                message: `${c.label}: ${formatCount(result.models.length)} models`,
                              }
                            : {
                                tone: 'warning',
                                title: 'Models not loaded',
                                message: `${c.label}: ${providerStatusLabel(result.status)}`,
                              },
                        );
                      },
                      onError: (error) => {
                        failed('Models not loaded', error);
                      },
                    });
                  }}
                >
                  Refresh models
                </Button>
                <Button
                  size="sm"
                  aria-label={`Change model: ${c.label}`}
                  onClick={() => {
                    setAction({ kind: 'model', config: c });
                  }}
                >
                  Change model
                </Button>
                <Button
                  size="sm"
                  aria-label={`Replace key: ${c.label}`}
                  onClick={() => {
                    setAction({ kind: 'key', config: c });
                  }}
                >
                  Replace key
                </Button>
                <Button
                  size="sm"
                  aria-label={`Test inference: ${c.label}`}
                  onClick={() => {
                    setAction({ kind: 'inference', config: c });
                  }}
                >
                  Test inference
                </Button>
              </>
            ) : null}
            {c.enabled ? (
              <Button
                size="sm"
                variant={c.active ? 'secondary' : 'primary'}
                aria-label={`${c.active ? 'Activate again' : 'Activate'}: ${c.label}`}
                onClick={() => {
                  setAction({ kind: 'activate', config: c });
                }}
              >
                {c.active ? 'Activate again' : 'Activate'}
              </Button>
            ) : null}
            {c.active ? null : c.enabled ? (
              <Button
                size="sm"
                variant="danger"
                aria-label={`Disable: ${c.label}`}
                onClick={() => {
                  setAction({ kind: 'disable', config: c });
                }}
              >
                Disable
              </Button>
            ) : (
              <Button
                size="sm"
                aria-label={`Enable: ${c.label}`}
                loading={enable.isPending && enable.variables === c.id}
                onClick={() => {
                  enable.mutate(c.id, {
                    onSuccess: () => {
                      toast.notify({
                        tone: 'success',
                        title: 'AI provider enabled',
                        message: c.label,
                      });
                    },
                    onError: (error) => {
                      failed('AI provider not enabled', error);
                    },
                  });
                }}
              >
                Enable
              </Button>
            )}
            {c.active ? null : (
              <Button
                size="sm"
                variant="danger"
                aria-label={`Remove: ${c.label}`}
                onClick={() => {
                  setAction({ kind: 'remove', config: c });
                }}
              >
                Remove
              </Button>
            )}
          </span>
        );
      },
    },
  ];

  const allConfigured = data
    ? data.registry.every((r) => data.configs.some((c) => c.provider === r.provider))
    : true;
  return (
    <Card
      title="AI providers"
      description="The model that answers questions. One provider is active for everyone. API keys are sent once to the Host, encrypted there and never shown again."
      actions={
        <Button
          variant="primary"
          icon={<Icon name="plus" size={16} />}
          disabled={!data || allConfigured}
          onClick={() => {
            setAction({ kind: 'add' });
          }}
        >
          Add provider
        </Button>
      }
    >
      {list.isPending ? <SkeletonLines label="Loading AI providers" lines={4} /> : null}
      {list.error ? (
        <ApiErrorState compact error={list.error} onRetry={() => void list.refetch()} />
      ) : null}
      {data ? (
        <>
          {data.storage === 'not_configured' ? <StorageBanner /> : null}
          <ActiveProvider data={data} />
          <DataTable
            caption="Configured AI providers"
            columns={columns}
            rows={data.configs}
            rowKey={(c) => c.id}
            busy={list.isFetching}
            emptyTitle="No AI provider is configured"
            emptyMessage="Questions use the provider set in the server environment."
          />
          <p className="mt-4 rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-fg-muted">
            Checks use the provider&apos;s model list and send no prompt. Only &quot;Test
            inference&quot; sends a prompt, after you confirm. Every change is recorded in the
            Host&apos;s audit table without the key.
          </p>
        </>
      ) : null}
      {data && action?.kind === 'add' ? <AddProviderDialog data={data} onClose={close} /> : null}
      {data && action?.kind === 'key' ? (
        <ReplaceKeyDialog
          config={action.config}
          storageReady={data.storage === 'ready'}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'model' ? (
        <ChangeModelDialog
          config={action.config}
          models={models.get(action.config.id)}
          onModels={storeModels}
          onClose={close}
        />
      ) : null}
      {data && action?.kind === 'inference' ? (
        <InferenceDialog data={data} config={action.config} onClose={close} />
      ) : null}
      {data && action?.kind === 'activate' ? (
        <ActivateDialog data={data} config={action.config} onClose={close} />
      ) : null}
      {action?.kind === 'disable' || action?.kind === 'remove' ? (
        <ConfirmDialog config={action.config} kind={action.kind} onClose={close} />
      ) : null}
    </Card>
  );
}
