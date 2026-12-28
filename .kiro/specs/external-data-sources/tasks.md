# Implementation Plan

## Overview

Eight independent stages on a local branch, each ending with local commits, a report and a stop for Project Owner review (W-08: no fetch, pull, push, pull request or merge). Nothing starts before the Project Owner approves this spec and the decisions EDS-1 to EDS-12 (`design.md` section 2). Each stage lists the decisions it needs; a stage whose decisions are not approved is skipped, not worked around. Tests use `_test` databases only; development business data, the trained model and the frozen contracts are never changed outside an approved contract commit.

Working rules: every code task runs its gates (Python: black, flake8, strict mypy, pytest, integration on `_test` stores; Host: typecheck, tests, DB tests; client: format, lint, typecheck, tests, build, Playwright). One commit per task after the staged secret scan and the MCP checksum check.

## Tasks

- [x] 0. Review gate
  - [x] 0.1 Project Owner review of `requirements.md` and `design.md` (2026-12-27): EDS-1, EDS-2, EDS-5, EDS-6, EDS-7, EDS-8, EDS-10 (b) and EDS-12 approved; decision record, exact amendments, migration plan and contract drafts in `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md` and `docs/contracts/drafts/`.
  - [x] 0.2 Decide EDS-3, EDS-4, EDS-9 and EDS-11 (decision record section 3); then apply the amendments of section 4 to `CONTRACT_DECISIONS.md` in one commit. Decided 2026-12-27 (EDS-9 with conditions); amendments applied as dated blocks that keep the original text (45 lines added, none removed).
  - [x] 0.3 Contract review package: previous contracts archived in `docs/contracts/archive/`; strict delta schemas for MCP 1.3.0 and REST 1.2.0 in `docs/contracts/drafts/` generated and checked (MCP 9 valid and 10 invalid examples; REST 31 examples and 14 negative cases; strictness and forbidden-field checks passed); migration DDL with append-only triggers, role permissions and rollback reviewed (decision record section 5). Contracts in force unchanged. **Stop: Stage 1 waits for Project Owner approval.**
  - _Requirements: 1_

Task ids: stages 1-8 are tasks P9-01 to P9-26 of the External Data Sources Extension in `TASK_BREAKDOWN.md` (decision record section 8). The `P9` prefix is an identifier only; Phases 7 and 8 are Not Started.

- [x] 1. Stage 1: internal source status and metadata (4 points; needs EDS-6 for the status fields)
  - [x] 1.1 Server-side `checkedAt`, `lastUpAt` and `not_configured` in Python `/internal/v1/status` and Host `system.status`; Data Sources screen uses them instead of per-browser memory.
  - [x] 1.2 ADMIN dataset metadata (version, generator, seed, as-of, customer count, generated at) from `dataset_metadata`; non-ADMIN version and as-of only.
  - [x] 1.3 Stage 1 report. **Stop.**
  - _Requirements: 2_

- [x] 2. Stage 2: external source registry and secure credentials (14 points; needs EDS-1, EDS-6, EDS-7, EDS-8, EDS-9)
  - [x] 2.1 Host migration as reviewed in decision record section 5 (tables, hand-written CHECKs, append-only triggers, TRUNCATE rule, readiness check of trigger state; DB tests for every refused and allowed change; backup of `datamind_host` first; applied to `datamind_host_test`, then `datamind_host`; reviewed rollback script).
  - [x] 2.2 Python: `cryptography` dependency, `DATA_SOURCE_MASTER_KEYS` keyring and AES-256-GCM sealing with AAD; egress resolver per decision record section 3.1 (every DNS result validated, CIDR allowlist, test-only loopback flag refused outside `APP_ENV` test or development, PostgreSQL `hostaddr` pinning and connected-peer check, `verify-full`, MongoDB fail-closed rule with `DATA_SOURCE_MONGODB_EGRESS_ENFORCED` or one IP-literal host with `directConnection`); CA bundle setting for `verify-full`.
  - [x] 2.3 Python `/internal/v1/sources/seal`, `/load`, `/retire`, `/reseal`, `/health` with strict schemas and fixed errors.
  - [x] 2.4 Host registry API (create, connection versions, test, disable, enable, remove, grants), audit rows, redaction tests.
  - [x] 2.5 Data Sources UI: external list, add source with inspection result, rotate credential, lifecycle actions; no secret in DOM, storage or caches.
  - [x] 2.6 Stage 2 report. **Stop.**
  - _Requirements: 3, 4, 5, 15, 16_

- [x] 3. Stage 3: schema discovery (10 points)
  - [x] 3.1 PostgreSQL and Supabase discovery from `pg_catalog` (relations, columns, types, keys, indexes, estimates; system schemas hidden), capped snapshot, partial on timeout.
  - [x] 3.2 MongoDB discovery from validators, indexes and a bounded `$sample`, with presence shares per path.
  - [x] 3.3 Masked preview (at most 10 rows, ADMIN, not stored, audited).
  - [x] 3.4 Discovery browser UI.
  - [x] 3.5 Stage 3 report. **Stop.**
  - _Requirements: 6, 7_

- [x] 4. Stage 4: mapping wizard and validation (13 points)
  - [x] 4.1 Mapping schema (Host Zod and Python Pydantic, identical rules), semantic types, value maps, derivations, as-of policy, currency, time zone.
  - [x] 4.2 Validator and bounded data checks (keys, nulls, observed values, orphans, timestamps, PII flags); capability computation; Legacy_Profile flag.
  - [x] 4.3 Capability probes (read-only, limited, counts only).
  - [x] 4.4 Mapping wizard UI (concept mapping, value-map editor, validation report, probes, activation).
  - [x] 4.5 Stage 4 report. **Stop.**
  - _Requirements: 8, 9, 10_

- [x] 5. Stage 5: session-aware source routing (14 points; needs EDS-2)
  - [x] 5.1 Token rules 1.3: Host mints the optional `dms` claim; Python verifier validates it; contract README and version bump in one approved commit.
  - [x] 5.2 Python guard binds the source per request; `ServicesFor(binding)`; `SOURCE_NOT_LOADED` and the Host's reload-and-retry.
  - [x] 5.3 Host grant checks before every request, run-start snapshot of versions, query-session columns, fixed errors before any tool call.
  - [x] 5.4 Workspace source selector and answer source label; `GET /analytics/data-sources`.
  - [x] 5.5 Stage 5 report. **Stop.**
  - _Requirements: 11, 16_

- [x] 6. Stage 6: PostgreSQL, Supabase and MongoDB adapters (13 points)
  - [x] 6.1 PostgreSQL semantic compiler (`psycopg.sql` identifiers, bound values, fixed templates, read-only transactions, limits).
  - [x] 6.2 MongoDB compiler (validated paths, operator allowlist, `maxTimeMS`, no server-side JavaScript).
  - [x] 6.3 Supabase presets (direct, session pooler, transaction pooler with per-transaction settings and no prepared statements); default-role warning.
  - [x] 6.4 Stage 6 report. **Stop.**
  - _Requirements: 5, 6, 12_

- [x] 7. Stage 7: semantic analysis and AI integration (13 points; needs EDS-10, EDS-5)
  - [x] 7.1 Legacy_Profile backends for `get_customer_metrics` and `search_activity_logs` with unchanged schemas (`54ce28f`: mapping and data checked at validation and every load, reasons as warnings, fail closed, never internal fallback; equal to the internal services on the same data); per-source tool advertising; `predict_churn` hidden for external sources (`424dff6`).
  - [x] 7.2 If EDS-10(b) is approved: MCP 1.3.0 `describe_data_source` and `analyze_metric` (Host schemas, fake server, export, Python, `contract:verify`).
  - [x] 7.3 Capability-aware system prompt, data-quality notes in answers, answer metadata with source, mapping version and as-of.
  - [x] 7.4 Stage 7 report. **Stop.**
  - _Requirements: 10, 12, 13, 14_

- [x] 8. Stage 8: final security and integration testing (9 points)
  - [x] 8.1 Isolation and lifecycle suite of `design.md` section 18 on two PostgreSQL and two MongoDB `_test` pairs; Supabase only with an Owner-provided project. Done on the internal `_test` stores plus the separate external test databases `datamind_ext_crm_test` (PostgreSQL) and `datamind_ext_shop_test` (MongoDB); Supabase not verified live (no project supplied).
  - [x] 8.2 Threat-model tests (forged claim, unauthorised selection, prompt injection in source data, SSRF classes, writable login), response and log secret scans.
  - [x] 8.3 Final gate, records, documentation, report. **Stop** before any GitHub operation.
  - _Requirements: 17_

## Implementation record (2026-12-28)

Commits on `feat/phase6-ui` (local only, W-08): `1ac3afd` (stage 1), `670fc15`, `66550ac`, `98b23b5`, `e05c0a6` (stage 2), `7d0eeb6` (stage 3), `6dcf409` (stage 4), `424dff6`, `51251cf` (stage 5 and MCP 1.3.0), `09db040` (stage 6 Supabase), `5b5bfaa`, `072ee95`, `fed8a96` (stages 7 and 8), and the records commit `665f5c8`. Final completion: `54ce28f` (P9-21 Legacy_Profile), `672e628` (deterministic timing tests), `48f15dd` (per-login connection bound, lifecycle tests), `2740f37` (live browser acceptance), and the final records commit. The audit hash chain is deferred: the append-only triggers stop changes through the application login, not by the database owner.
