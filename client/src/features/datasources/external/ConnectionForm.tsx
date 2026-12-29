/**
 * Structured connection settings for PostgreSQL, Supabase PostgreSQL and
 * MongoDB (REST 1.2.0 ConnectionSettings). There is no URL field: the browser
 * never builds or sees a connection string. The password lives in component
 * state only and is sent once in the request body.
 */
import type { ConnectionSettings, SourceEngine } from '../../../api/schemas/dataSources';
import { SelectField, TextField } from '../../../components/ui/Field';

export interface SettingsDraft {
  readonly engine: SourceEngine;
  readonly host: string;
  readonly port: string;
  readonly database: string;
  readonly username: string;
  readonly tlsOff: boolean;
  readonly caBundleId: string;
  readonly connectionMode: 'direct' | 'session_pooler' | 'transaction_pooler';
  readonly projectRef: string;
  readonly hosts: string;
  readonly authSource: string;
  readonly replicaSet: string;
}

export const EMPTY_DRAFT: SettingsDraft = {
  engine: 'postgresql',
  host: '',
  port: '5432',
  database: '',
  username: '',
  tlsOff: false,
  caBundleId: '',
  connectionMode: 'direct',
  projectRef: '',
  hosts: '',
  authSource: 'admin',
  replicaSet: '',
};

const TIMEOUTS = { connectTimeoutMs: 5000, queryTimeoutMs: 5000, poolMaxSize: 2 } as const;

export function draftFromSettings(settings: ConnectionSettings): SettingsDraft {
  if (settings.engine === 'mongodb') {
    return {
      ...EMPTY_DRAFT,
      engine: 'mongodb',
      hosts: settings.hosts.join(', '),
      database: settings.database,
      username: settings.username,
      authSource: settings.authSource,
      tlsOff: !settings.tls,
      replicaSet: settings.replicaSet ?? '',
    };
  }
  return {
    ...EMPTY_DRAFT,
    engine: settings.engine,
    host: settings.host,
    port: String(settings.port),
    database: settings.database,
    username: settings.username,
    tlsOff: settings.tlsMode === 'disable',
    caBundleId: settings.caBundleId ?? '',
    ...(settings.engine === 'supabase'
      ? { connectionMode: settings.connectionMode, projectRef: settings.projectRef }
      : {}),
  };
}

/** The draft as REST ConnectionSettings; the Host validates it with the exact contract rules. */
export function settingsFromDraft(d: SettingsDraft): ConnectionSettings {
  if (d.engine === 'mongodb') {
    return {
      engine: 'mongodb',
      hosts: d.hosts
        .split(',')
        .map((h) => h.trim())
        .filter((h) => h.length > 0),
      database: d.database.trim(),
      username: d.username.trim(),
      authSource: d.authSource.trim() || 'admin',
      tls: !d.tlsOff,
      replicaSet: d.replicaSet.trim() || null,
      ...TIMEOUTS,
    };
  }
  if (d.engine === 'supabase') {
    return {
      engine: 'supabase',
      host: d.host.trim(),
      port: d.connectionMode === 'transaction_pooler' ? 6543 : 5432,
      database: d.database.trim() || 'postgres',
      username: d.username.trim(),
      tlsMode: 'verify-full',
      caBundleId: d.caBundleId.trim() || null,
      connectionMode: d.connectionMode,
      projectRef: d.projectRef.trim(),
      ...TIMEOUTS,
    };
  }
  return {
    engine: 'postgresql',
    host: d.host.trim(),
    port: Number(d.port) || 5432,
    database: d.database.trim(),
    username: d.username.trim(),
    tlsMode: d.tlsOff ? 'disable' : 'verify-full',
    caBundleId: d.caBundleId.trim() || null,
    ...TIMEOUTS,
  };
}

/**
 * Supabase presets (P9-20, Supabase "Connect to your database" guide): copy the
 * host from the dashboard's Connect dialog; the Host checks the combination.
 */
export function supabaseHostHint(d: Pick<SettingsDraft, 'connectionMode' | 'projectRef'>): string {
  const ref = d.projectRef.trim() || '<project-ref>';
  return d.connectionMode === 'direct'
    ? `db.${ref}.supabase.co (port 5432). Supabase's root certificate must be installed for verify-full (CA bundle id).`
    : d.connectionMode === 'session_pooler'
      ? 'aws-<index>-<region>.pooler.supabase.com (port 5432), as shown in the Connect dialog.'
      : `aws-<index>-<region>.pooler.supabase.com, or db.${ref}.supabase.co for the dedicated pooler (port 6543).`;
}

export function supabaseUserHint(d: Pick<SettingsDraft, 'connectionMode' | 'projectRef'>): string {
  const ref = d.projectRef.trim() || '<project-ref>';
  const name =
    d.connectionMode === 'direct'
      ? '<role>'
      : `<role>.${ref} (shared pooler) or <role> (dedicated pooler)`;
  return `A dedicated read-only role: ${name}. Never postgres, service_role, authenticated or anon.`;
}

export function ConnectionFields({
  draft,
  onChange,
  lockEngine = false,
}: {
  readonly draft: SettingsDraft;
  readonly onChange: (next: SettingsDraft) => void;
  readonly lockEngine?: boolean;
}) {
  const set = (patch: Partial<SettingsDraft>) => {
    onChange({ ...draft, ...patch });
  };
  return (
    <div className="flex flex-col gap-4">
      <SelectField
        label="Database type"
        value={draft.engine}
        disabled={lockEngine}
        options={[
          { value: 'postgresql', label: 'PostgreSQL' },
          { value: 'supabase', label: 'Supabase PostgreSQL' },
          { value: 'mongodb', label: 'MongoDB' },
        ]}
        onChange={(e) => {
          const engine = e.target.value as SourceEngine;
          set({
            engine,
            port: '5432',
            database: engine === 'supabase' ? 'postgres' : draft.database,
            tlsOff: false,
          });
        }}
      />
      {draft.engine === 'mongodb' ? (
        <>
          <TextField
            label="Hosts"
            hint="host:port, comma-separated. Without the operator's egress attestation only one IP address is accepted. mongodb+srv is not supported."
            value={draft.hosts}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              set({ hosts: e.target.value });
            }}
          />
          <TextField
            label="Authentication database"
            value={draft.authSource}
            autoComplete="off"
            onChange={(e) => {
              set({ authSource: e.target.value });
            }}
          />
          <TextField
            label="Replica set (optional)"
            value={draft.replicaSet}
            autoComplete="off"
            onChange={(e) => {
              set({ replicaSet: e.target.value });
            }}
          />
        </>
      ) : (
        <>
          {draft.engine === 'supabase' ? (
            <>
              <SelectField
                label="Connection mode"
                value={draft.connectionMode}
                options={[
                  { value: 'direct', label: 'Direct connection (port 5432)' },
                  { value: 'session_pooler', label: 'Session pooler (port 5432)' },
                  { value: 'transaction_pooler', label: 'Transaction pooler (port 6543)' },
                ]}
                onChange={(e) => {
                  set({ connectionMode: e.target.value as SettingsDraft['connectionMode'] });
                }}
              />
              <TextField
                label="Project reference"
                hint="The 20-character id in your Supabase project URL."
                value={draft.projectRef}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  set({ projectRef: e.target.value });
                }}
              />
            </>
          ) : null}
          <TextField
            label="Host"
            hint={draft.engine === 'supabase' ? supabaseHostHint(draft) : undefined}
            value={draft.host}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              set({ host: e.target.value });
            }}
          />
          {draft.engine === 'postgresql' ? (
            <TextField
              label="Port"
              inputMode="numeric"
              value={draft.port}
              onChange={(e) => {
                set({ port: e.target.value });
              }}
            />
          ) : null}
        </>
      )}
      <TextField
        label="Database"
        value={draft.database}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          set({ database: e.target.value });
        }}
      />
      <TextField
        label="Read-only user name"
        hint={
          draft.engine === 'supabase'
            ? supabaseUserHint(draft)
            : 'A dedicated login with SELECT (or MongoDB read) on the tables you will map. Never an owner, service_role or postgres login.'
        }
        value={draft.username}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          set({ username: e.target.value });
        }}
      />
      {draft.engine !== 'supabase' ? (
        <label className="flex items-start gap-2 text-body-sm text-fg">
          <input
            type="checkbox"
            className="mt-1"
            checked={draft.tlsOff}
            onChange={(e) => {
              set({ tlsOff: e.target.checked });
            }}
          />
          <span>
            Disable TLS (test databases on this machine only; refused for any other host and in
            production)
          </span>
        </label>
      ) : null}
    </div>
  );
}
