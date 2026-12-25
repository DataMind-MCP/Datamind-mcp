# Requirements: Phase 6, remaining Host APIs and the eight Stitch screens

## Introduction

Phase 6 delivers the deterministic REST contract (P6-03), the Python internal read-only REST endpoints (P6-04), the remaining Host APIs (P6-05 to P6-07), the frontend foundation (P6-08 to P6-11), the eight screens (P6-12 to P6-17) and the accessibility pass (P6-18). P6-01 (hosted LLM tuning) is deferred by the Project Owner until a real provider and key are separately authorised. P6-02 (real-Python conformance in CI) is planned for Stage 5 under an open decision (OD-P6-6).

The Project Owner split Phase 6 into five stages on one local branch, `feat/phase6-ui` (from `0dfc80c`), with a review checkpoint between stages. Stage 1 covers the baseline, this spec and P6-03 only.

Sources: `docs/phase6/PHASE6_READINESS_REPORT.md`, `TASK_BREAKDOWN.md` (P6-01 to P6-18), `prd.md` (FR-01 to FR-10, sections 8, 9, 11, 12, 15), `ARCHITECTURE.md`, `CONTRACT_DECISIONS.md` D10, `docs/api/`, `design-preference/` (eight `code.html` screens and `DESIGN.md`).

## Glossary

- **Host**: the Node API in `host/`, the only server the browser calls.
- **Client**: the React application in `client/`.
- **REST_Contract**: `docs/contracts/rest-api-contract.json` (machine-readable) and `docs/api/rest-contract.md` (prose), produced by P6-03.
- **Internal_API**: the Python endpoints under `/internal/v1/*`, called only by the Host with the per-request service token.
- **Field_Rules**: the D10 role rules that null or refuse fields for VIEWER.
- **Stitch_Reference**: `design-preference/<screen>/code.html` and `screen.png`, the screen-level visual references (never modified).
- **Illustrative_Value**: any number, name, model, server, provider or email that appears in a Stitch file without coming from an API.

## Approved direction (Project Owner, Phase 6 Stage 1 prompt)

Dark-only interface; the eight `code.html` files are the visual references; one design-token system; self-hosted Inter and JetBrains Mono; the React 19, Vite and TypeScript foundation where suitable; TanStack Query; Recharts; MSW for tests only; same-origin `/api/v1` only; access token in memory; refresh token in the HttpOnly cookie; one shared refresh per tab; one retry after refresh; streaming with `fetch` and a stream reader; validation of every response and stream frame; no direct call to PostgreSQL, MongoDB, the Internal_API, MCP or an LLM. Additive Host routes and migrations only; existing authentication and RBAC preserved; user administration ADMIN-only; deactivation instead of deletion; refresh in its own documented rate-limit bucket; no raw health errors, credentials, model paths or PII exposed; `local-rule` LLM kept; the 50 stored development churn predictions kept (no full scoring batch); cross-validation metrics instead of an invented validation split; no fabricated feature-importance values. No GitHub operation; `main` and the Phase 3, 4 and 5 branches untouched.

## Requirement 1: Stage gating, branch and records

1. All Phase 6 work SHALL happen on the local branch `feat/phase6-ui` created from `0dfc80c`. `main`, `feat/phase3-data`, `feat/phase4-mcp-tools` and `feat/phase5-ml` SHALL NOT change.
2. No fetch, pull, push, sync, publish, pull request or merge SHALL run (W-08).
3. Each stage SHALL end with local commits, a report and a stop for Project Owner review. A stage SHALL NOT start before the previous stage is approved.
4. Baseline checks SHALL be recorded before any change: Python Quality_Gate, Host typecheck and tests, MCP contract SHA-256.
5. The MCP contract `docs/contracts/mcp-tool-contract.json` SHALL stay byte-identical (SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`).

## Requirement 2: REST contract (P6-03, Stage 1)

1. The REST_Contract SHALL define every D10 Host endpoint (overview, customers list, customer detail, customer activity, churn predict, churn overview, model metrics, session list, session detail, session trace, system status), the user-administration endpoints of Requirement 6, and the matching Internal_API endpoints.
2. For each endpoint it SHALL state: method, path, authentication, allowed roles, Field_Rules, query or body schema (strict), `data` schema (strict, camelCase), error codes with HTTP status, rate-limit tier, and at least one example that validates against the schemas.
3. Host responses SHALL use the existing envelope `{ success, data, meta, error }`. Internal_API responses SHALL return the same `data` object without the envelope, and errors as `{ code, message }`.
4. Business-data responses SHALL carry `dataMode: 'live' | 'demo'` (D10).
5. No schema SHALL contain a password hash, token, credential, URL, connection string, file path, artifact checksum, library version, stack trace, driver message or raw health error. Customer emails SHALL be masked.
6. The REST_Contract SHALL document the separate refresh rate-limit bucket.
7. Where the Project Owner has not yet decided a refinement (OD-P6-10 remainder, OD-P6-11, OD-P6-12, OD-P6-13), the contract SHALL keep the approved D10 shape, state the open item, and describe the proposed change without adopting it.
8. Automated tests SHALL check that every schema is valid JSON Schema 2020-12, every example validates, every object refuses unknown keys, every `data` property is camelCase, no forbidden field appears, every referenced error code is defined, the endpoint set equals D10 plus user administration, and the MCP contract checksum is unchanged.
9. P6-03 SHALL be marked Completed only after the Project Owner has reviewed the REST_Contract (its acceptance text).

## Requirement 3: Python internal REST (P6-04, Stage 2)

1. Every Internal_API endpoint SHALL require a valid per-request service token (HS256, `iss` `datamind-host`, `aud` `datamind-mcp`, `sub`, `role`, at most 60 s) and refuse anything else with 401 before handling.
2. Each endpoint SHALL apply the Field_Rules for the token role, reuse the existing service layer (no second copy of any query), use the read-only runtime logins, and return strict camelCase `data` matching the REST_Contract.
3. Model metrics SHALL come from the committed model metadata only; nothing is typed by hand.

## Requirement 4: Host data, status and session APIs (P6-05, P6-06, Stage 2)

1. The Host SHALL add the D10 routes additively, with the existing authentication, RBAC, validation, envelope, correlation id and rate limiting.
2. The Host SHALL call the Internal_API through a client with a timeout, one retry on network or 5xx errors, and strict validation of every response; an invalid response SHALL be `INVALID_UPSTREAM_RESPONSE` (502).
3. A model-dependent call without an active model SHALL return `MODEL_UNAVAILABLE` (503).
4. The trace migration SHALL add `query_session_events` only, store observable `progress` and `tool` payloads plus a terminal marker, at most 100 events per session, and never store the result, model text, raw arguments or the unmasked question.
5. Session detail and trace SHALL be readable by their owner only; another user's or an unknown id SHALL be 404.
6. `GET /system/status` (ADMIN) SHALL report component states and latencies only, never error strings, URLs, keys or paths.

## Requirement 5: Refresh rate-limit bucket (Stage 2)

1. `POST /auth/refresh` SHALL use its own ip-keyed rate-limit bucket with its own settings, separate from `POST /auth/login`. Login keeps its current bucket and defaults.

## Requirement 6: User administration (P6-07, Stage 2)

1. Every user-administration route SHALL be ADMIN-only.
2. Users SHALL be deactivated and reactivated, never deleted. Deactivation SHALL revoke the user's refresh tokens.
3. An administrator SHALL NOT change their own role or deactivate themselves, and the last active ADMIN SHALL NOT be demoted or deactivated.
4. No response SHALL contain a password or password hash.

## Requirement 7: Frontend foundation (P6-08 to P6-11, Stage 3)

1. Reusable files of `origin/feat/fe-foundation` SHALL be copied from the local ref (read-only); that branch SHALL NOT be edited or merged. `npm ci`, format check, lint, typecheck, tests and build SHALL pass. The client CI job SHALL be reconciled with `react-client-ci`.
2. The client SHALL be dark-only, use one token system from `DESIGN.md`, and self-host Inter and JetBrains Mono. No CDN SHALL be loaded.
3. The client SHALL call only same-origin `/api/v1`. The access token SHALL live in memory only; the refresh token SHALL stay in the HttpOnly cookie; a 401 SHALL trigger one shared refresh per tab and at most one retry; refresh failure SHALL clear state and return to Login.
4. Every response envelope and stream frame SHALL be validated before use.
5. Routes SHALL be protected; role-aware navigation SHALL never replace server checks, and every 403 SHALL be handled.

## Requirement 8: Screens (P6-12 to P6-17, Stage 4)

1. Each screen SHALL follow its Stitch_Reference layout and the token system, and show only API data.
2. Each data view SHALL have loading, empty, error, forbidden and demo states, and a model-unavailable state where it shows model data.
3. No Illustrative_Value SHALL be shown as real. Controls without an API SHALL be omitted or shown as unavailable as decided under OD-P6-12.
4. Customer emails SHALL appear masked only. Streamed answers SHALL keep ` [unverified]` markers.
5. Traces SHALL show only observable events; no parameters, model text or reasoning.

## Requirement 9: Accessibility, responsiveness and tests (P6-18, Stage 5)

1. Keyboard use, visible focus, contrast (WCAG 2.2 AA) and the 1024 and 768 px layouts SHALL pass.
2. Component and route tests SHALL pass; each chart SHALL have a table alternative.

## Requirement 10: Out of scope

Phase 7 and Phase 8 work, MCP contract changes, FC-01 to FC-05, a full development scoring batch, retraining, P6-01 until separately authorised.
