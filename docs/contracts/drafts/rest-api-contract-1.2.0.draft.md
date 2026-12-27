# REST contract 1.2.0 — review draft (not in force)

Status: Stage 0 review draft, 2026-12-27. Approved in direction by the Project Owner (DS-3, DS-8, EDS-3, EDS-4, EDS-9, EDS-11). **The machine-readable delta is `rest-api-contract-1.2.0.delta.schema.json` (this folder): 17 new Host endpoints, 6 internal endpoints, 30 new `$defs`, 4 replaced `$defs`, 9 inherited `$defs` copied verbatim, 7 new error codes, 31 examples and 14 negative cases (including TLS-off on a remote host, `require`, a mixed loopback and remote MongoDB seed list without TLS, and an `EgressPolicy` without `mongodbHostnames`), all checked.** Where this page and the JSON differ, the JSON wins. The contract in force stays `docs/contracts/rest-api-contract.json` 1.1.0 (SHA-256 `ff38ac3b…5770a`) until the approved contract commits of tasks P9-01 (status fields), P9-05 (registry) and P9-16 (selection), each updating the JSON, the Host Zod mirrors, the client schemas and `server/tests/test_rest_contract.py` together. Previous versions are archived in `docs/contracts/archive/` (1.0.0 `2cba4d05…a8bab`, 1.1.0 `ff38ac3b…5770a`).

## 1. Convention changes

- `host`, `hosts` and `port` are allowed only inside `ConnectionSettings` in `admin.dataSources.*` responses (ADMIN only); every other forbidden response name stays forbidden everywhere. The test gets a narrowly scoped, documented exception.
- `SourcePassword` (1-1024, `writeOnly`) appears in request bodies only. No Host response carries a password, ciphertext, nonce, tag or key version.
- Only the internal `seal` and `reseal` responses carry `SealedSecret`, to the Host.

## 2. Changed endpoints

| Endpoint | Change |
|---|---|
| `system.status` | `ComponentState` gains `checkedAt`, `lastUpAt`, status `not_configured`; `DatasetState` gains `generatorVersion`, `seed`, `customerCount`, `generatedAt` |
| `analytics.query` | Optional `dataSourceId` (`internal` or a UUID); `FORBIDDEN_SOURCE`, `SOURCE_DISABLED`, `SOURCE_UNAVAILABLE`, `RESOURCE_NOT_FOUND` before any LLM or tool call |
| `analytics.sessions.list`, `.detail` | Optional `dataSource` provenance (`id`, `label`, `kind`, `connectionVersion`, `mappingVersion`, `asOf`) |
| D10 dashboards | Unchanged (EDS-11) |

The workspace gets selectable sources from the new `analytics.dataSources`; `analytics.capabilities` is unchanged.

## 3. New Host endpoints (ADMIN unless stated; bearer; tier `global`)

`admin.dataSources.list`, `.create`, `.detail`, `.connectionVersion` (edit or rotate), `.test`, `.discover`, `.discovery`, `.preview` (≤ 10 rows, masked and hidden fields, not stored), `.createMapping`, `.validateMapping`, `.testMapping`, `.activate`, `.disable`, `.enable`, `.remove` (204, soft delete, refused while active), `.setGrants`; `analytics.dataSources` (all roles).

Connection settings are structured (`PostgresSettings`, `SupabaseSettings` with `connectionMode` and `projectRef`, `MongoSettings` with no `+srv` host); there is no URL field. Remote PostgreSQL and Supabase use `tlsMode: verify-full` (`require` is not accepted); remote MongoDB uses `tls: true` with certificate and hostname verification. `tlsMode: disable` and `tls: false` validate only for loopback hosts (enforced in the schema) and are honoured only under the test-only flag (EDS-9). A MongoDB DNS host name is accepted only when the operator has set `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true`; otherwise MongoDB hosts must be IP literals. `EgressPolicy` in the `admin.dataSources.list` response shows `allowedCidrs`, `loopbackForTests` and `mongodbHostnames` read-only; no endpoint changes them.

`MappingDocument` (EDS-3) records: `asOf.policy` (`request_time` default, or `mapped_field` with a field), `asOf.timeZone`, `asOf.timestampFields`, `asOf.history` (`earliest`, `latest`, `maxRangeDays` ≤ 365), the currency, and per concept the relation, primary key, relationships and fields (fixed DataMind field names per concept; path, semantic type, optional, PII flag, value map, money scale, time zone, or a fixed derivation).

## 4. Errors

`FORBIDDEN_SOURCE` 403, `SOURCE_DISABLED` 403, `SOURCE_ACTIVE` 409, `SOURCE_UNAVAILABLE` 503, `SOURCE_CHECK_FAILED` 422, `MAPPING_INVALID` 422, `SOURCE_STORAGE_UNAVAILABLE` 503; duplicate name `RESOURCE_ALREADY_EXISTS` 409; activation without passing checks `SEMANTIC_VALIDATION_ERROR` 422. `details.reason` values are fixed `SourceCheckStatus` codes, including `egress_refused`.

## 5. Internal API (`/internal/v1/sources/*`, Python, Host only, role ADMIN)

`seal` (egress, TLS, read-only inspection, AES-256-GCM sealing; `sealed: null` when the inspection fails), `load`, `retire`, `reseal` (master-key rotation, unknown key versions listed), `health` (also returns Python's effective `EgressPolicy`), and the operations `inspect`, `discover`, `preview`, `validate`, `probe`.

## 6. Per-session routing requirements

1. The selection travels as `analytics.query.dataSourceId`; absent = internal.
2. Before any LLM or tool call, the Host checks: the source is active, the caller has a grant or is ADMIN, the current versions are loaded. Otherwise it refuses with a fixed error.
3. The Host snapshots `(id, connection version, mapping version)` at run start, records it on the query session, and sends it as `dms` on every Host-to-Python request of the run. An activation during the run affects only new runs.
4. Python binds the source per HTTP request (`ContextVar`) and resolves services per `(id, cv, mv)`. There is no process-global source, shared lease or cached result across sources.
5. The LLM never sees source ids, credentials, hosts or physical names. It cannot select a source: no tool argument and no request field it controls carries routing data.
