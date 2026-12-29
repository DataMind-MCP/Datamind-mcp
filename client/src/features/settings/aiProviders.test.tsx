import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import type { Services } from '../../app/services';
import { exampleData } from '../../test/contractFixtures';
import { FakeHost, type FakeAiConfig, type FakeAiProviders } from '../../test/fakeHost';
import { renderApp } from '../../test/renderApp';
import { providerErrorMessage } from './adminErrors';

/** A test-only key string: it must never appear in the DOM, storage or the query caches. */
const KEY = 'sk-test-DO-NOT-SHOW-0123456789abcdef';
const LOCAL = 'Offline rule engine (not a language model)';

async function openSettings(role: 'ADMIN' | 'DATA_ANALYST' | 'VIEWER', host = new FakeHost()) {
  const view = renderApp('/settings', { role, host });
  // The first render of a file also compiles the lazy page module.
  await screen.findByRole('heading', { level: 1, name: 'Settings' }, { timeout: 15_000 });
  return { ...view, user: userEvent.setup() };
}

async function openAdmin(host = new FakeHost()) {
  const view = await openSettings('ADMIN', host);
  const card = await screen.findByRole('region', { name: 'AI providers' });
  await within(card).findByRole('region', { name: 'Active provider' });
  return { ...view, card };
}

const active = (card: HTMLElement) => within(card).getByRole('region', { name: 'Active provider' });

const rowOf = (card: HTMLElement, label: string) => {
  const table = within(card).getByRole('table', { name: 'Configured AI providers' });
  const row = within(table)
    .getAllByRole('row')
    .find((r) => within(r).queryByText(label, { exact: true }));
  if (!row) throw new Error(`no row for ${label}`);
  return row;
};

const aiCalls = (host: FakeHost) =>
  host.calls.filter((c) => c.path.startsWith('/admin/ai-providers'));

const bodiesOf = (host: FakeHost, route: string) =>
  host.aiBodies.filter((b) => (b as { route: string }).route === route);

/** The key is nowhere the page or its caches can keep it. */
async function expectNoKey(services: Services) {
  expect(document.body.innerHTML).not.toContain(KEY);
  for (const storage of [window.localStorage, window.sessionStorage]) {
    for (let i = 0; i < storage.length; i += 1) {
      const name = storage.key(i) ?? '';
      expect(`${name}=${storage.getItem(name) ?? ''}`).not.toContain(KEY);
    }
  }
  const queries = services.queryClient
    .getQueryCache()
    .getAll()
    .map((q) => ({ key: q.queryKey, data: q.state.data }));
  expect(JSON.stringify(queries)).not.toContain(KEY);
  // Settled mutations with a key are reset and have gcTime 0: they leave the cache at once.
  await waitFor(() => {
    const mutations = services.queryClient
      .getMutationCache()
      .getAll()
      .map((m) => ({ variables: m.state.variables, data: m.state.data }));
    expect(JSON.stringify(mutations)).not.toContain(KEY);
  });
}

function addConfig(host: FakeHost, config: Partial<FakeAiConfig> & Pick<FakeAiConfig, 'provider'>) {
  const label =
    host.aiProviders.registry.find((r) => r.provider === config.provider)?.label ?? config.provider;
  host.aiProviders.configs.push({
    id: `00000000-0000-4000-8000-0000000000c${String(host.aiProviders.configs.length)}`,
    label,
    modelId: `${config.provider}-example-1`,
    keyConfigured: true,
    enabled: true,
    active: false,
    lastValidatedAt: null,
    lastValidationStatus: null,
    lastInferenceTestAt: null,
    lastInferenceStatus: null,
    createdAt: '2026-12-26T09:00:00.000Z',
    updatedAt: '2026-12-26T09:00:00.000Z',
    ...config,
  });
}

describe('AI provider error messages', () => {
  it('uses fixed texts and the status label of details.reason', () => {
    expect(
      providerErrorMessage(
        new ApiError({
          kind: 'http',
          status: 422,
          code: 'PROVIDER_CHECK_FAILED',
          reason: 'auth_failed',
        }),
      ),
    ).toBe(
      'The AI provider did not accept the key or model. Check them and try again. Result: Key rejected.',
    );
    expect(
      providerErrorMessage(new ApiError({ kind: 'http', status: 409, code: 'PROVIDER_ACTIVE' })),
    ).toBe('This AI provider is active. Activate another provider first.');
    expect(
      providerErrorMessage(
        new ApiError({ kind: 'http', status: 503, code: 'PROVIDER_STORAGE_UNAVAILABLE' }),
      ),
    ).toMatch(/key storage is not configured/);
    expect(
      providerErrorMessage(new ApiError({ kind: 'http', status: 503, code: 'LLM_NOT_AVAILABLE' })),
    ).toMatch(/An administrator must fix or replace it/);
  });
});

describe('Settings → AI providers', () => {
  it('ADMIN sees the active provider and the configured providers; opening makes only the list call', async () => {
    const host = new FakeHost();
    const { card } = await openAdmin(host);
    const current = active(card);
    expect(within(current).getByText('xAI (Grok)')).toBeInTheDocument();
    expect(within(current).getByText('grok-example-1')).toBeInTheDocument();
    expect(within(current).getByText('Configured by an administrator')).toBeInTheDocument();
    expect(within(current).getByText('26 Dec 2026, 10:00 UTC')).toBeInTheDocument();
    const xai = rowOf(card, 'xAI (Grok)');
    expect(within(xai).getByText('Active')).toBeInTheDocument();
    expect(within(xai).getByText('Working · 26 Dec 2026, 10:00 UTC')).toBeInTheDocument();
    expect(within(xai).getByText('Never')).toBeInTheDocument();
    const local = rowOf(card, LOCAL);
    expect(within(local).getByText('Not checked')).toBeInTheDocument();
    expect(within(local).getByRole('button', { name: `Activate: ${LOCAL}` })).toBeInTheDocument();
    // Opening the screen reads the Host database only: no check, model list or inference call.
    await waitFor(() => {
      expect(host.count('/system/status')).toBeGreaterThan(0);
    });
    expect(aiCalls(host).map((c) => `${c.method} ${c.path}`)).toEqual(
      aiCalls(host).map(() => 'GET /admin/ai-providers'),
    );
    expect(aiCalls(host).length).toBeGreaterThan(0);
    expect(host.aiBodies).toEqual([]);
  });

  it.each(['DATA_ANALYST', 'VIEWER'] as const)(
    '%s does not see the section and makes no AI provider call',
    async (role) => {
      const { host } = await openSettings(role);
      await screen.findByText('local-rule');
      expect(screen.queryByRole('region', { name: 'AI providers' })).not.toBeInTheDocument();
      expect(aiCalls(host)).toEqual([]);
    },
  );

  it('adds a provider: check the key, choose a model, save; the key is cleared and never shown', async () => {
    const host = new FakeHost();
    const { card, user, services } = await openAdmin(host);
    await user.click(within(card).getByRole('button', { name: 'Add provider' }));
    const dialog = screen.getByRole('dialog', { name: 'Add AI provider' });
    const select = within(dialog).getByLabelText('Provider');
    // Providers already configured cannot be chosen again.
    const disabled = within(select)
      .getAllByRole<HTMLOptionElement>('option')
      .filter((o) => o.disabled)
      .map((o) => o.value);
    expect(disabled).toEqual(['xai', 'local-rule']);
    expect(select).toHaveValue('anthropic');
    const key = within(dialog).getByLabelText('API key');
    expect(key).toHaveAttribute('type', 'password');
    expect(key).toHaveAttribute('autocomplete', 'off');
    expect(key).toHaveAttribute('spellcheck', 'false');
    expect(key).toHaveValue('');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(key, KEY);
    await user.click(within(dialog).getByRole('button', { name: 'Check key and load models' }));
    const model = await within(dialog).findByLabelText('Model');
    expect(
      within(model)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['anthropic-example-1', 'anthropic-example-2']);
    await user.selectOptions(model, 'anthropic-example-2');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Add AI provider' })).not.toBeInTheDocument();
    });
    expect(await screen.findByText('AI provider saved')).toBeInTheDocument();
    const row = rowOf(card, 'Anthropic (Claude)');
    expect(within(row).getByText('anthropic-example-2')).toBeInTheDocument();
    // Key saved: Yes, Enabled: Yes (never the key or a masked copy).
    expect(within(row).getAllByText('Yes')).toHaveLength(2);
    expect(bodiesOf(host, 'test')).toEqual([{ route: 'test', provider: 'anthropic', apiKey: KEY }]);
    expect(bodiesOf(host, 'create')).toEqual([
      { route: 'create', provider: 'anthropic', apiKey: KEY, modelId: 'anthropic-example-2' },
    ]);
    // Reopening starts with an empty key field.
    await user.click(within(card).getByRole('button', { name: 'Add provider' }));
    const again = screen.getByRole('dialog', { name: 'Add AI provider' });
    expect(within(again).getByLabelText('API key')).toHaveValue('');
    await user.click(within(again).getByRole('button', { name: 'Cancel' }));
    await expectNoKey(services);
  });

  it('anthropic through a gateway: the base URL and Bearer scheme go to the check and the save', async () => {
    const host = new FakeHost();
    const { card, user } = await openAdmin(host);
    await user.click(within(card).getByRole('button', { name: 'Add provider' }));
    const dialog = screen.getByRole('dialog', { name: 'Add AI provider' });
    expect(within(dialog).getByLabelText('Provider')).toHaveValue('anthropic');
    expect(within(dialog).queryByLabelText('Gateway base URL')).not.toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(/Use an Anthropic-compatible gateway/));
    await user.type(
      within(dialog).getByLabelText('Gateway base URL'),
      'https://api.fableaiapi.com',
    );
    expect(within(dialog).getByLabelText('Authentication header')).toHaveValue('bearer');
    await user.type(within(dialog).getByLabelText('API key'), KEY);
    await user.click(within(dialog).getByRole('button', { name: 'Check key and load models' }));
    await user.selectOptions(await within(dialog).findByLabelText('Model'), 'anthropic-example-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Add AI provider' })).not.toBeInTheDocument();
    });
    const endpoint = { baseUrl: 'https://api.fableaiapi.com', authScheme: 'bearer' };
    expect(bodiesOf(host, 'test')).toEqual([
      { route: 'test', provider: 'anthropic', apiKey: KEY, endpoint },
    ]);
    expect(bodiesOf(host, 'create')).toEqual([
      {
        route: 'create',
        provider: 'anthropic',
        apiKey: KEY,
        modelId: 'anthropic-example-1',
        endpoint,
      },
    ]);
  });

  it('a rejected key shows "Key rejected" and saves nothing', async () => {
    const host = new FakeHost();
    host.aiChecks.set('anthropic', 'auth_failed');
    const { card, user, services } = await openAdmin(host);
    await user.click(within(card).getByRole('button', { name: 'Add provider' }));
    const dialog = screen.getByRole('dialog', { name: 'Add AI provider' });
    await user.type(within(dialog).getByLabelText('API key'), KEY);
    await user.click(within(dialog).getByRole('button', { name: 'Check key and load models' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Key rejected. The provider did not confirm this key; nothing was saved.',
    );
    expect(within(dialog).queryByLabelText('Model')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(bodiesOf(host, 'create')).toEqual([]);
    expect(host.aiProviders.configs).toHaveLength(2);
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    await expectNoKey(services);
  });

  it('without key storage: the banner shows and keyed providers cannot be saved; local-rule can', async () => {
    const host = new FakeHost();
    host.aiProviders = exampleData('admin.aiProviders.list', 1) as FakeAiProviders;
    const { card, user } = await openAdmin(host);
    expect(within(card).getByRole('note')).toHaveTextContent(
      'Saving API keys is disabled: the Host has no encryption key (LLM_CREDENTIALS_KEYS). The environment provider keeps working.',
    );
    const current = active(card);
    expect(within(current).getByText('OpenAI')).toBeInTheDocument();
    expect(within(current).getByText('gpt-6-luna')).toBeInTheDocument();
    expect(within(current).getByText('From the server environment')).toBeInTheDocument();
    expect(within(card).getByText('No AI provider is configured')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Add provider' }));
    const dialog = screen.getByRole('dialog', { name: 'Add AI provider' });
    expect(within(dialog).getByRole('note')).toHaveTextContent(/Saving API keys is disabled/);
    expect(within(dialog).getByLabelText('API key')).toBeDisabled();
    expect(
      within(dialog).getByRole('button', { name: 'Check key and load models' }),
    ).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText('Provider'), 'local-rule');
    expect(within(dialog).queryByLabelText('API key')).not.toBeInTheDocument();
    expect(within(dialog).getByText(/baseline-keyword-router-v1/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(card).findByText(LOCAL)).toBeInTheDocument();
    expect(bodiesOf(host, 'create')).toEqual([
      { route: 'create', provider: 'local-rule', modelId: 'baseline-keyword-router-v1' },
    ]);
    expect(bodiesOf(host, 'test')).toEqual([]);
  });

  it('activates after confirmation; the active card and capabilities follow', async () => {
    const host = new FakeHost();
    const { card, user } = await openAdmin(host);
    const capsBefore = host.count('/analytics/capabilities');
    await user.click(
      within(rowOf(card, LOCAL)).getByRole('button', { name: `Activate: ${LOCAL}` }),
    );
    const confirm = screen.getByRole('alertdialog', { name: `Activate ${LOCAL}?` });
    expect(confirm).toHaveTextContent(
      `New questions will use ${LOCAL} · baseline-keyword-router-v1. Questions already running keep their provider.`,
    );
    expect(bodiesOf(host, 'activate')).toEqual([]);
    await user.click(within(confirm).getByRole('button', { name: 'Activate' }));
    await waitFor(() => {
      expect(within(active(card)).getByText(LOCAL)).toBeInTheDocument();
    });
    expect(within(active(card)).getByText('baseline-keyword-router-v1')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(within(rowOf(card, LOCAL)).getByText('Active')).toBeInTheDocument();
    expect(within(rowOf(card, 'xAI (Grok)')).queryByText('Active')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(host.count('/analytics/capabilities')).toBeGreaterThan(capsBefore);
    });
  });

  it('a failed activation keeps the previous provider and says so with the fixed message', async () => {
    const host = new FakeHost();
    addConfig(host, { provider: 'groq' });
    host.aiChecks.set('groq', 'auth_failed');
    const { card, user } = await openAdmin(host);
    await user.click(within(rowOf(card, 'Groq')).getByRole('button', { name: 'Activate: Groq' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Activate Groq?' });
    await user.click(within(confirm).getByRole('button', { name: 'Activate' }));
    const alert = await within(confirm).findByRole('alert');
    expect(alert).toHaveTextContent(
      'The AI provider did not accept the key or model. Check them and try again. Result: Key rejected.',
    );
    expect(alert).toHaveTextContent(
      'The previous provider is still active: xAI (Grok) · grok-example-1.',
    );
    expect(alert).toHaveTextContent('Reference: trace-error-0001');
    expect(confirm).not.toHaveTextContent('raw server text');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(within(active(card)).getByText('xAI (Grok)')).toBeInTheDocument();
    // The Host recorded the failed check; the list shows it after the refetch.
    await waitFor(() => {
      expect(within(rowOf(card, 'Groq')).getByText(/^Key rejected · /)).toBeInTheDocument();
    });
  });

  it('the inference test needs a confirmation that names the cost, then shows status and latency', async () => {
    const host = new FakeHost();
    const { card, user } = await openAdmin(host);
    await user.click(
      within(rowOf(card, 'xAI (Grok)')).getByRole('button', { name: 'Test inference: xAI (Grok)' }),
    );
    const confirm = screen.getByRole('alertdialog', { name: 'Test inference with xAI (Grok)' });
    expect(confirm).toHaveTextContent(
      'Sends one short prompt to xAI (Grok). Your provider may charge for it.',
    );
    expect(bodiesOf(host, 'inference-test')).toEqual([]);
    await user.click(within(confirm).getByRole('button', { name: 'Send test prompt' }));
    const details = await within(confirm).findByLabelText('Inference test result');
    expect(within(details).getByText('Working')).toBeInTheDocument();
    expect(within(details).getByText('640 ms')).toBeInTheDocument();
    expect(within(details).getByText('12 in · 3 out')).toBeInTheDocument();
    expect(bodiesOf(host, 'inference-test')).toEqual([
      {
        route: 'inference-test',
        configId: '00000000-0000-4000-8000-0000000000a1',
        body: { confirmUsage: true },
      },
    ]);
    await user.click(within(confirm).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(
        within(rowOf(card, 'xAI (Grok)')).getByText('Working · 26 Dec 2026, 11:00 UTC'),
      ).toBeInTheDocument();
    });
  });

  it('replaces a key: the field is cleared after a rejection and after success', async () => {
    const host = new FakeHost();
    host.aiChecks.set('xai', 'auth_failed');
    const { card, user, services } = await openAdmin(host);
    await user.click(
      within(rowOf(card, 'xAI (Grok)')).getByRole('button', { name: 'Replace key: xAI (Grok)' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Replace the key of xAI (Grok)' });
    expect(within(dialog).getByRole('note')).toHaveTextContent(/until you activate it again/);
    const field = within(dialog).getByLabelText('New API key');
    expect(field).toHaveAttribute('type', 'password');
    await user.type(field, KEY);
    await user.click(within(dialog).getByRole('button', { name: 'Replace key' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Result: Key rejected.');
    expect(field).toHaveValue('');
    await expectNoKey(services);

    host.aiChecks.delete('xai');
    await user.type(field, KEY);
    await user.click(within(dialog).getByRole('button', { name: 'Replace key' }));
    expect(await screen.findByText('API key replaced')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Replace the key/ })).not.toBeInTheDocument();
    expect(bodiesOf(host, 'update')).toHaveLength(2);
    await user.click(
      within(rowOf(card, 'xAI (Grok)')).getByRole('button', { name: 'Replace key: xAI (Grok)' }),
    );
    expect(
      within(screen.getByRole('dialog', { name: /Replace the key/ })).getByLabelText('New API key'),
    ).toHaveValue('');
    await expectNoKey(services);
  });

  it('changes the model from the refreshed list', async () => {
    const host = new FakeHost();
    const { card, user } = await openAdmin(host);
    await user.click(
      within(rowOf(card, 'xAI (Grok)')).getByRole('button', { name: 'Change model: xAI (Grok)' }),
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Change the model of xAI (Grok)' });
    expect(bodiesOf(host, 'models')).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Load models' }));
    const model = await within(dialog).findByLabelText('Model');
    await user.selectOptions(model, 'grok-example-2');
    await user.click(within(dialog).getByRole('button', { name: 'Change model' }));
    await waitFor(() => {
      expect(within(rowOf(card, 'xAI (Grok)')).getByText('grok-example-2')).toBeInTheDocument();
    });
    expect(bodiesOf(host, 'update')).toEqual([
      {
        route: 'update',
        configId: '00000000-0000-4000-8000-0000000000a1',
        modelId: 'grok-example-2',
      },
    ]);
  });

  it('the active configuration offers no disable or remove; a refused removal shows the 409 text', async () => {
    const host = new FakeHost();
    const { card, user } = await openAdmin(host);
    const xai = rowOf(card, 'xAI (Grok)');
    expect(within(xai).queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
    expect(within(xai).queryByRole('button', { name: /^Disable/ })).not.toBeInTheDocument();
    expect(
      within(xai).getByRole('button', { name: 'Activate again: xAI (Grok)' }),
    ).toBeInTheDocument();

    // Another admin activated local-rule meanwhile: the Host refuses (409 PROVIDER_ACTIVE).
    host.failures.set('admin.aiProviders.remove', { status: 409, code: 'PROVIDER_ACTIVE' });
    await user.click(within(rowOf(card, LOCAL)).getByRole('button', { name: `Remove: ${LOCAL}` }));
    const confirm = screen.getByRole('alertdialog', { name: `Remove ${LOCAL}?` });
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(
      'This AI provider is active. Activate another provider first.',
    );
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
  });

  it('disables, enables and removes an inactive configuration (204)', async () => {
    const host = new FakeHost();
    const { card, user } = await openAdmin(host);
    await user.click(within(rowOf(card, LOCAL)).getByRole('button', { name: `Disable: ${LOCAL}` }));
    await user.click(
      within(screen.getByRole('alertdialog', { name: `Disable ${LOCAL}?` })).getByRole('button', {
        name: 'Disable',
      }),
    );
    await waitFor(() => {
      expect(within(rowOf(card, LOCAL)).getByText('Disabled')).toBeInTheDocument();
    });
    expect(
      within(rowOf(card, LOCAL)).queryByRole('button', { name: /^Activate/ }),
    ).not.toBeInTheDocument();
    await user.click(within(rowOf(card, LOCAL)).getByRole('button', { name: `Enable: ${LOCAL}` }));
    await waitFor(() => {
      expect(within(rowOf(card, LOCAL)).queryByText('Disabled')).not.toBeInTheDocument();
    });
    await user.click(within(rowOf(card, LOCAL)).getByRole('button', { name: `Remove: ${LOCAL}` }));
    const confirm = screen.getByRole('alertdialog', { name: `Remove ${LOCAL}?` });
    expect(confirm).toHaveTextContent(/cannot be undone/);
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(within(card).queryByText(LOCAL)).not.toBeInTheDocument();
    });
    expect(host.aiProviders.configs.map((c) => c.provider)).toEqual(['xai']);
    expect(host.calls.some((c) => c.method === 'DELETE' && c.path.endsWith('0000000000a2'))).toBe(
      true,
    );
  });

  it('Settings shows the model from capabilities', async () => {
    await openSettings('VIEWER');
    const caps = screen.getByRole('region', { name: 'Analytics configuration' });
    expect(await within(caps).findByText('baseline-keyword-router-v1')).toBeInTheDocument();
  });
});
