# REST contract 1.2.0 — draft (not in force)

Status: draft, 2026-12-27. Approved in direction by the Project Owner (DS-3, DS-8). The contract in force is `docs/contracts/rest-api-contract.json` 1.1.0. This draft becomes the contract through the approved contract commits of stages 1, 2 and 5 (tasks P9-01, P9-05, P9-16), each updating the JSON, the Host Zod mirrors, the client schemas and `server/tests/test_rest_contract.py` together. All additions are additive; every object stays strict and camelCase.

## 1. Rule change required

`test_rest_contract.py` forbids response fields named `host`, `port`, `url`, `uri` and others in every response. The ADMIN source detail must show the non-secret connection settings an ADMIN entered (host name and port). Proposed rule: `host`, `hosts` and `port` are allowed only inside `ConnectionSettings` in responses of `admin.dataSources.*` (ADMIN only); every other forbidden name (`password`, `secret`, `url`, `uri`, `dsn`, `connectionstring`, `ciphertext`, `nonce`, `keyversion`, …) stays forbidden everywhere. The test gets a narrowly scoped, documented exception. Internal infrastructure hosts are never returned.

## 2. Changes to existing endpoints

| Endpoint | Change |
|---|---|
| `system.status` (ADMIN) | Each component gains `checkedAt` (ISO timestamp, server-side) and `lastUpAt` (ISO timestamp or null); `status` gains `not_configured`. `dataset` gains `generatorVersion`, `seed`, `customerCount`, `generatedAt` (from `dataset_metadata`). |
| `analytics.query` | Body gains optional `dataSourceId` (UUID, or the literal `internal`; absent = internal). New errors: `FORBIDDEN_SOURCE` 403, `SOURCE_DISABLED` 403, `SOURCE_UNAVAILABLE` 503, `RESOURCE_NOT_FOUND` 404 (unknown or deleted source), all before any LLM or tool call. |
| `analytics.sessions.list`, `analytics.sessions.detail` | Items gain optional `dataSource`: `{ id, label, kind, connectionVersion, mappingVersion }` or null (internal). |
| `analytics.capabilities` | Gains `dataSources`: the selectable sources (same shape as `analytics.dataSources`) — or the client calls `analytics.dataSources`; one of the two, decided in P9-17. |
| D10 dashboard endpoints | Unchanged (EDS-11): no `source` parameter. |

## 3. New endpoints

All ADMIN-only unless stated, bearer auth, rate tier `global` (open item AIP-RL), strict bodies. `password` (1-1024 characters, `writeOnly`) appears in request bodies only.

| Id | Method and path | Body | `data` |
|---|---|---|---|
| `admin.dataSources.list` | `GET /admin/data-sources` | none | `{ internal: InternalSourceStatus, sources: DataSourceSummary[], egress: { allowedCidrs: string[], loopbackForTests: boolean } }` |
| `admin.dataSources.create` | `POST /admin/data-sources` (201) | `{ name, engine, settings: ConnectionSettings, password }` | `DataSourceDetail` (inspection included) |
| `admin.dataSources.detail` | `GET /admin/data-sources/{sourceId}` | none | `DataSourceDetail` |
| `admin.dataSources.connectionVersion` | `POST /admin/data-sources/{sourceId}/connection-versions` (201) | `{ settings?: ConnectionSettings, password? }` (at least one) | `DataSourceDetail` |
| `admin.dataSources.test` | `POST /admin/data-sources/{sourceId}/test` | empty | `Inspection` |
| `admin.dataSources.discover` | `POST /admin/data-sources/{sourceId}/discover` (201) | empty | `DiscoverySummary` |
| `admin.dataSources.discovery` | `GET /admin/data-sources/{sourceId}/discoveries/{discoveryId}` | none | `DiscoverySnapshot` |
| `admin.dataSources.preview` | `POST /admin/data-sources/{sourceId}/preview` | `{ discoveryId, relation: RelationRef, limit (1-10) }` | `{ columns: string[], rows: Record<string, Cell>[], masked: string[] }` (not stored) |
| `admin.dataSources.createMapping` | `POST /admin/data-sources/{sourceId}/mapping-versions` (201) | `{ discoveryId, mapping: MappingDocument }` | `MappingVersion` (structural validation included) |
| `admin.dataSources.validateMapping` | `POST /admin/data-sources/{sourceId}/mapping-versions/{version}/validate` | empty | `ValidationReport` |
| `admin.dataSources.testMapping` | `POST /admin/data-sources/{sourceId}/mapping-versions/{version}/test` | empty | `{ probes: Probe[] }` |
| `admin.dataSources.activate` | `POST /admin/data-sources/{sourceId}/activate` | `{ connectionVersion, mappingVersion }` | `DataSourceDetail` |
| `admin.dataSources.disable` / `.enable` | `POST /admin/data-sources/{sourceId}/disable` / `enable` | empty | `DataSourceDetail` |
| `admin.dataSources.remove` | `DELETE /admin/data-sources/{sourceId}` | none | 204 |
| `admin.dataSources.setGrants` | `PUT /admin/data-sources/{sourceId}/grants` | `{ roles: Role[], userIds: uuid[] }` | `{ roles, userIds }` |
| `analytics.dataSources` (all roles) | `GET /analytics/data-sources` | none | `{ items: SelectableSource[] }` |

## 4. Shapes

- `ConnectionSettings` (discriminated by `engine`):
  - `postgresql`: `{ host, port, database, username, tlsMode: 'verify-full' | 'disable', caBundleId?: string | null, connectTimeoutMs, queryTimeoutMs, poolMaxSize }`. `disable` is accepted only for loopback hosts under the test-only flag (EDS-9).
  - `supabase`: the PostgreSQL fields plus `connectionMode: 'direct' | 'session_pooler' | 'transaction_pooler'` and `projectRef` (`^[a-z0-9]{20}$`); `tlsMode` is always `verify-full`.
  - `mongodb`: `{ hosts: string[] (1-5, host or host:port, no +srv), database, username, authSource, tls: true, replicaSet?, connectTimeoutMs, queryTimeoutMs, poolMaxSize }`.
- `Inspection`: `{ status: SourceCheckStatus, reachable, readOnly, violations: string[] (fixed codes), tls: string, latencyMs, checkedAt }`. `SourceCheckStatus`: `ok`, `unreachable`, `timeout`, `auth_failed`, `tls_required`, `tls_failed`, `permission_denied`, `not_read_only`, `egress_refused`, `capacity`, `error`.
- `DataSourceSummary`: `{ id, name, engine, status: 'draft' | 'active' | 'disabled' | 'deleted', currentConnectionVersion, currentMappingVersion, health: { status: 'up' | 'down' | 'unknown' | 'not_configured', latencyMs, checkedAt, lastUpAt }, capabilities: Capability[], legacyProfile, createdAt, updatedAt, disabledAt }`.
- `DataSourceDetail`: summary plus `settings: ConnectionSettings`, `inspection: Inspection | null`, `connectionVersions: { version, createdAt, inspectionStatus }[]`, `mappingVersions: { version, connectionVersion, validatedAt, testedAt, legacyProfile }[]`, `grants: { roles, userIds }`. Never the password, ciphertext, nonce, tag or key version.
- `DiscoverySummary`: `{ id, connectionVersion, partial, relations: integer, fields: integer, createdAt }`.
- `DiscoverySnapshot`: summary plus `relations: { schema: string | null, name, kind: 'table' | 'view' | 'materialized_view' | 'foreign_table' | 'collection', estimatedRows: integer | null, fields: { path, type, nullable, primaryKey, presence: number | null }[], foreignKeys: { fields: string[], target: RelationRef, targetFields: string[] }[], indexes: { fields: string[], unique: boolean }[] }[]` (at most 200 relations, 200 fields each).
- `RelationRef`: `{ schema: string | null, name }` (`schema` null for MongoDB).
- `MappingDocument`: the schema of `.kiro/specs/external-data-sources/design.md` section 6 (concepts, relations, primary keys, fields with semantic types, value maps, derivations, relationships, as-of policy, currency, time zone).
- `MappingVersion`: `{ version, connectionVersion, discoveryId, mapping, validation: ValidationReport | null, capabilities, legacyProfile, validatedAt, testedAt, createdAt }`.
- `ValidationReport`: `{ blocking: Issue[], warnings: Issue[], unverified: Issue[], capabilities: { id, available, missing: string[] }[], legacyProfile }`; `Issue`: `{ code, concept, field: string | null, count: integer | null }` with fixed codes and fixed messages on the client.
- `Probe`: `{ capability, status: 'ok' | 'failed' | 'skipped', count: integer | null, latencyMs: integer | null, code: string | null }`.
- `SelectableSource`: `{ id: 'internal' | uuid, label, kind: 'internal' | 'external', capabilities: Capability[] }`.
- `InternalSourceStatus`: the three internal databases with the `system.status` component fields.
- `Capability`: the enum of MCP 1.3.0 section 3.1.

## 5. Errors

New codes: `FORBIDDEN_SOURCE` 403, `SOURCE_DISABLED` 403, `SOURCE_ACTIVE` 409 (remove or edit-in-place of an active source), `SOURCE_UNAVAILABLE` 503 (`details.reason`: a `SourceCheckStatus`), `SOURCE_CHECK_FAILED` 422 (`details.reason`), `MAPPING_INVALID` 422 (`details.codes`: fixed issue codes), `SOURCE_STORAGE_UNAVAILABLE` 503 (no `DATA_SOURCE_MASTER_KEYS` on Python). Duplicate name: `RESOURCE_ALREADY_EXISTS` 409. Activation without a passing inspection, validation and probe set: 422 `SEMANTIC_VALIDATION_ERROR`.

## 6. Internal API (`/internal/v1/sources/*`, Python, Host only, role ADMIN)

| Method and path | Body | Result |
|---|---|---|
| `POST /internal/v1/sources/seal` | `{ sourceId, connectionVersion, engine, settings, password }` | `{ inspection, sealed: { ciphertext, nonce, tag, keyVersion } }` (base64; the only response anywhere that carries ciphertext, Host-only) |
| `POST /internal/v1/sources/load` | `{ sourceId, connectionVersion, mappingVersion, engine, settings, sealed, mapping }` | `{ loaded: true, capabilities, legacyProfile }` |
| `POST /internal/v1/sources/retire` | `{ sourceId }` | `{ retired: true }` |
| `POST /internal/v1/sources/reseal` | `{ items: { sourceId, connectionVersion, engine, sealed }[] }` | `{ items: { sourceId, connectionVersion, sealed }[], unknownKeyVersions: … }` |
| `POST /internal/v1/sources/inspect`, `/discover`, `/preview`, `/validate`, `/probe` | the source reference plus the operation's parameters | the matching shapes of section 4 |
| `GET /internal/v1/sources/health` | none | `{ items: { sourceId, status, latencyMs, checkedAt, lastUpAt }[] }` |
