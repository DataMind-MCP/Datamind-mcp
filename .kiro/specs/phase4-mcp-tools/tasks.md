# Implementation Plan

## Overview

This plan implements the spec `phase4-mcp-tools` on the local branch `feat/phase4-mcp-tools` (created from `577cc8d`). It covers P4-01 to P4-07 and P4-09, three checkpoints and a final report. P4-08 stays Blocked by P5-09 (OD-3). Contract v1.1.0 does not change. **No task after task 1 starts until the Project Owner approves this spec and answers the open items UI-1 to UI-8 (design section 13) that the task depends on.**

W-08 applies to every step: local commits only; no `git fetch`, `pull`, `push`, sync, publish, pull request, merge or GitHub Actions run; no change to `main`, `develop` or `feat/phase3-data`; no history rewrite, `--amend`, `reset --hard` or branch deletion. The stop rule: when the final report (task 12) is delivered, work stops. No Phase 5 work.

Working rules for every task:

- **Order.** Tasks run in the order of the dependency graph, one task at a time. A task starts only when every task in its "Depends on" line is Completed.
- **Tests.** Every task that changes Python code adds tests that run without a database, then runs the Quality_Gate from `server/` (`black --check --diff .`, `flake8 .`, `mypy`, `pytest`). All four must exit 0 in the same run.
  - After 3 failed fix-and-re-run attempts the task is marked Blocked and the Project Owner is told.
  - Fixes never delete tests, add skip markers, or add `noqa`, `type: ignore` or configuration exclusions unless the reason is recorded in `PROGRESS_LOG.md`.
- **Evidence.** Figures written to any document are copied from command output, with the command. No estimate is written as a result.
- **Commits.** Each task ends with (a) the work commit, whose message names the task id (for example `P4-01: ...`), and (b) a follow-up commit that adds the SHA to the `PROGRESS_LOG.md` entry and ticks this file's boxes.
  - Stage files by name only.
  - Check `git diff --cached --stat` and run the staged-diff secret scan (0 hits) before each commit.
- **Invariants checked at every checkpoint:**
  - Contract SHA-256 `df6b40b0...4fdf0`.
  - `git diff --exit-code --quiet d981059 -- docs/contracts/mcp-tool-contract.json` exit 0.
  - `status.ps1 -Verify` 31 passed.
  - `datamind_host` fingerprint unchanged (until task 11).
  - No Host file changed (`git diff --stat 577cc8d -- host/` empty).
- **Blocked tasks.** A task blocked by something outside its dependencies (an unanswered UI item, an unavailable database) is marked Blocked in `TASK_BREAKDOWN.md` with the blocker named, and the Project Owner is told.

## Tasks

- [x] 1. Phase 4 start (OD-1, OD-2, OD-10)
  - [x] 1.1 Verify the start commit and create the branch
    - `git rev-parse --short HEAD` = `577cc8d` on `feat/phase3-data`, then `git switch -c feat/phase4-mcp-tools 577cc8d`. Verified: `feat/phase3-data` `577cc8d`, `main` `1922ef6`.
    - _Requirements: 1.1, 17.1_
  - [x] 1.2 Record the Baseline
    - Quality_Gate: black 122 files unchanged, flake8 0, mypy 0 (122 files), pytest `635 passed, 283 skipped`. `status.ps1 -Verify` 31 passed, 0 failed. Host fingerprint `7b0bf736...91441` (users 0, refresh_tokens 0, query_sessions 0, mcp_tool_audit_logs 0, 2 migrations). Contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`, diff against `d981059` exit 0. Working tree: only `docs/phase4/` untracked.
    - _Requirements: 1.2_
  - [x] 1.3 Commit the readiness report
    - `d4e621a` `Phase 4: readiness report (W-08, local)`. Staged-diff scan 0 hits.
    - _Requirements: 1.3, 17.2_
  - [x] 1.4 Dependency verification (OD-9, read-only)
    - Installed `fastmcp 4.2.7`, `mcp 2.3.0`, `pydantic 2.14.4`, `jsonschema 4.26.0` (transitive). PyPI: newest `fastmcp 4.2.11`, `mcp 2.4.1`; no advisory on the pinned versions. FastMCP behaviour probes F1 to F12 (design 1.4). No dependency change proposed.
    - _Requirements: 16.1_
  - [x] 1.5 Commit this spec
    - Done: `fe2a52e` (spec files only); the Progress_Log entry is in `781bb02`.
    - Stage `.kiro/specs/phase4-mcp-tools/requirements.md`, `design.md`, `tasks.md`, `.config.kiro` by name. Commit `Phase 4: spec phase4-mcp-tools (W-08, local)`. Nothing else staged.
    - _Requirements: 1.4, 17.2_
  - [x] 1.6 Project Owner review (Checkpoint A)
    - Ask the Project Owner to approve the spec and answer UI-1 to UI-8. Record the answers in `PROGRESS_LOG.md` and, where they change a requirement, in this spec (a separate commit). **Stop until approved.**
    - _Requirements: 1.4_

- [x] 2. P4-01 Strict contract models
  - Depends on: task 1 approved; UI-3 answered (UI-1 for the `DateRangeDTO` bound optionality).
  - [x] 2.1 Create `server/app/models/contract.py` with every argument and result model of design 3.3, using the conventions of design 3.2 (optional arguments without a `null` branch, required nullable results without a default, `exclude_unset` serialisation, semantic validators).
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.9_
  - [x] 2.2 Make `server/app/services/dto.py` re-export the result classes (UI-3). Change `filters` to the typed `CustomerFilters` and update the Customer_Service construction of `filters` only. Every Phase 3 test passes unchanged.
    - _Requirements: 2.7, 14.4_
  - [x] 2.3 Tests `tests/test_contract_models.py`
    - Compare each model's JSON schema with the contract at every level: properties, `required`, `additionalProperties`, enums, patterns, bounds.
    - Validate valid and invalid samples per tool.
    - Check that an explicit `null` is refused for optional arguments.
    - Check date and timestamp rules (365 and 366 days, end before start, offset-less timestamps as UTC).
    - Check that no `churn_risk_source`, `event_id`, `not_scorable` or `feature_payload` field exists.
    - Check that the `predict_churn` models validate the contract samples.
    - _Requirements: 2.8_
  - [x] 2.4 Quality_Gate. `PROGRESS_LOG.md` entry. `TASK_BREAKDOWN.md` P4-01 Completed. Commit and follow-up.
    - _Requirements: 17.2, 17.3, 17.4_

- [x] 3. P4-02 Service composition and `get_customer_metrics`
  - Depends on: task 2; UI-1 answered.
  - [x] 3.1 `server/app/services/runtime.py`: `ToolServices` and `build_tool_services` (design 4.1), with the async bridge and budget formula. Tests with a slow fake (timeout → `ServiceError("timeout")`) and the budget value for the default settings.
    - _Requirements: 3.1, 3.3_
  - [x] 3.2 `server/app/mcp/errors.py`: the `ServiceError` mapping table (design 8.2) and the safe validation-message builder (design 8.4). Tests with marker inputs prove that no input value appears.
    - _Requirements: 8.1, 8.2, 8.3_
  - [x] 3.3 `ContractMiddleware` (rename and extend `rbac_middleware.py`): the role gate kept as is, plus the error shaping of design 8.1 (ValidationError, NotFoundError, non-JSON ToolError, other exceptions) and logging per design 8.5.
    - _Requirements: 8.4, 8.5, 8.6, 9.1, 15.4_
  - [x] 3.4 `server/app/mcp/server.py`: `build_contract_server(services)`, with `build_mcp_server()` unchanged. `server/app/tools/__init__.py` `register_tools`. `server/app/main.py` wiring (design 4.2). Correct the stale `app/mcp/__init__.py` docstring.
    - _Requirements: 3.2, 3.4, 3.5, 3.6_
  - [x] 3.5 UI-1 implementation as decided (Customer_Repository `validate_date_range`, its SQL condition and `DateRangeDTO`, with tests), or the recorded refusal behaviour.
    - _Requirements: 4.8, 14.4_
  - [x] 3.6 `server/app/tools/get_customer_metrics.py` (design 5.1): contract description, `readOnlyHint`, explicit `output_schema`, result without `churn_risk_sources`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9_
  - [x] 3.7 Replace the empty-list assertions in `tests/test_mcp_transport.py` with the exact list at this point (`get_customer_metrics`; no resources yet), and record the reason (UI-8). Live MCP tests with fake services:
    - each filter and every allowed value;
    - date range;
    - default and explicit limit;
    - empty result;
    - ADMIN, DATA_ANALYST and VIEWER allowed;
    - invalid arguments;
    - each `ServiceError` category.
    - _Requirements: 11.1, 11.3, 11.6_
  - [x] 3.8 Extend `tests/test_dev_smoke.py` with an MCP-level `get_customer_metrics` call against the development stores (default call returns 20 customers, summary 2000, emails masked).
    - _Requirements: 11.5_
  - [x] 3.9 Quality_Gate. Import-boundary test unchanged and green. `PROGRESS_LOG.md`. P4-02 Completed. Commit and follow-up.
    - _Requirements: 3.2, 17.2, 17.3, 17.4_

- [x] 4. P4-03 `search_activity_logs`
  - Depends on: task 3; UI-2 answered.
  - [x] 4.1 A test of the current `timestamp_range: {}` behaviour. Then apply the UI-2 decision (repository change only if needed, with tests).
    - _Requirements: 5.6, 14.4_
  - [x] 4.2 `server/app/tools/search_activity_logs.py` (design 5.2).
    - _Requirements: 5.1, 5.2, 5.4, 5.7_
  - [x] 4.3 Live MCP tests:
    - VIEWER gets `FORBIDDEN_ROLE` before any service call (the fake records no call);
    - ADMIN and DATA_ANALYST succeed;
    - `returned == len(events)`;
    - full-match `event_counts`;
    - newest first;
    - `Z` timestamps;
    - no `event_id`;
    - unknown customer gives an empty result, with the actual `event_counts` value recorded;
    - invalid `user_id` (`CUST 1/../admin`), missing `user_id`, empty `event_types`, 10 event types, reversed range.
    - Update the exact tool list in `test_mcp_transport.py`.
    - _Requirements: 5.3, 5.5, 11.1, 11.3_
  - [x] 4.4 Development smoke: MCP-level call for one real customer and an unknown customer.
    - _Requirements: 11.5_
  - [x] 4.5 Quality_Gate. `PROGRESS_LOG.md`. P4-03 Completed. Commit and follow-up.
    - _Requirements: 17.2, 17.3, 17.4_

- [x] 5. Checkpoint B: early verifier run
  - Depends on: task 4.
  - [x] 5.1 Start the Python server on the development stores (background process) and run `npm run contract:verify -- --url http://localhost:8000/mcp` from `host/`. Record every line.
    - Expected: `auth.*`, `connect` and every check of `get_customer_metrics` and `search_activity_logs` PASS (including `reject.*` and `search_activity_logs.rbac`); `host_client` PASS; `retrieve_domain_context.advertised` and `predict_churn.advertised` FAIL (not built yet, or never built in Phase 4).
    - Any other FAIL or WARN is fixed in its task before continuing, or reported.
    - _Requirements: 12.1_
  - [x] 5.2 Record the call latency of both tools as measured by the verifier or the smoke test (design 4.1).
    - _Requirements: 3.3_
  - [x] 5.3 Invariants (Overview list). `PROGRESS_LOG.md` entry. Commit.
    - _Requirements: 14.1, 14.2, 14.3, 17.3_

- [x] 6. P4-04 `retrieve_domain_context` and curated content
  - Depends on: task 5; UI-5 answered.
  - [x] 6.1 Write `server/app/domain_context/churn.json`, `metrics.json`, `schema.json`, `guardrails.json` (design 6.1, 6.4).
    - Each entry records its source.
    - The Rule_V1 text matches data dictionary 11.2 exactly and is labelled as an operational business rule.
    - No probability, model band, model threshold or metric.
    - _Requirements: 6.3, 6.4, 6.5, 15.5_
  - [x] 6.2 `server/app/services/domain_context.py`: loader (fixed file list, strict validation, `ConfigurationError` without content) and matcher (design 6.3). Wire it into `ToolServices`.
    - _Requirements: 6.2, 6.6, 6.9_
  - [x] 6.3 `server/app/tools/retrieve_domain_context.py` (design 5.3).
    - _Requirements: 6.1, 6.7, 6.8_
  - [x] 6.4 Tests:
    - file validation and broken-file refusal;
    - determinism (seeded property test, `tests/prop.py`);
    - topic filter;
    - at most 5 matches;
    - score 0 excluded and no match gives `[]`;
    - the Rule_V1 equality test against the data dictionary text;
    - forbidden-word check on `churn`;
    - live MCP calls for all three roles;
    - `reject.empty_query` and `reject.unknown_topic`.
    - Update the exact tool list.
    - _Requirements: 6.2, 6.6, 11.1, 11.3_
  - [x] 6.5 Quality_Gate. `PROGRESS_LOG.md`. P4-04 Completed. Commit and follow-up.
    - _Requirements: 17.2, 17.3, 17.4_

- [x] 7. P4-05 Three resources
  - Depends on: task 6.
  - [x] 7.1 `server/app/services/resources.py`: the PostgreSQL schema text (constant table and `dataset_metadata` values), the MongoDB schema text (constants and the D6 table), and the model metadata `{"status":"not_trained"}` (design 7.2, 7.3).
    - _Requirements: 7.2, 7.3, 7.4, 15.5_
  - [x] 7.2 `server/app/resources/catalog.py` and `register_resources` with the D4 URIs and MIME types (design 7.1).
    - _Requirements: 7.1_
  - [x] 7.3 `ContractMiddleware.on_list_resources` and `on_read_resource`, plus `RESOURCE_ROLES` and `can_read_resource` in `app/security/rbac.py` (design 7.5).
    - _Requirements: 7.6, 9.3_
  - [x] 7.4 Tests:
    - drift tests against `0001_business_schema.sql` and `activity_events.validator.json`;
    - exact `not_trained` JSON;
    - no role names or credentials in the content;
    - `resources/list` exact;
    - 3 roles × 3 resources allowed, and no token gives 401;
    - metadata unavailable gives a safe error with no content;
    - unknown URI refused.
    - Update the resource list in `test_mcp_transport.py`.
    - Development smoke: read all three resources (as-of `2026-12-23` in the PostgreSQL text).
    - _Requirements: 7.5, 7.6, 7.7, 11.1, 11.2, 11.5_
  - [x] 7.5 Quality_Gate. `PROGRESS_LOG.md`. P4-05 Completed. Commit and follow-up.
    - _Requirements: 17.2, 17.3, 17.4_

- [x] 8. P4-06 Boundary validation, limits and error mapping (completion)
  - Depends on: tasks 3 to 7 (P4-06's documented dependency is P4-02; its scope covers every tool).
  - [x] 8.1 Review every tool and resource path against design 8. Add tests for any path not yet covered:
    - limits (`limit` 0, 1, 50, 51; 51 ids; `query` 501 characters);
    - explicit `null`;
    - non-JSON `ToolError` normalisation;
    - `predict_churn` direct calls per design 8.3 (UI-7);
    - log records free of arguments and markers (`caplog`).
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_
  - [x] 8.2 Quality_Gate. `PROGRESS_LOG.md`. P4-06 Completed. Commit and follow-up.
    - _Requirements: 17.2, 17.3, 17.4_

- [x] 9. P4-07 Python test completion
  - Depends on: task 8; UI-4 answered.
  - [x] 9.1 `tests/test_tool_schemas.py`: the advertised `inputSchema` and `outputSchema` vs the contract (design 10); exactly three tools with `readOnlyHint`; `predict_churn` absent.
    - _Requirements: 9.4, 10.1, 10.2_
  - [x] 9.2 Result validation: every result produced in the live tests and the development smoke validates against its advertised `outputSchema` and the contract result schema (validator per UI-4).
    - _Requirements: 10.2, 11.3_
  - [x] 9.3 Role-matrix test on one shared session with changing identities (design 9; 3 roles × 4 tools, non-contract names, 3 roles × 3 resources, no token).
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 11.2_
  - [x] 9.4 Seeded property tests (design 15, properties 1 to 5) over generated valid and invalid arguments with marker strings.
    - _Requirements: 11.3, 11.4_
  - [x] 9.5 Run the destructive integration suite on the Test_Targets (existing harness). It must still pass with no skips.
    - _Requirements: 11.7, 14.4_
  - [x] 9.6 Quality_Gate. `PROGRESS_LOG.md` with every count. P4-07 Completed. Commit and follow-up.
    - _Requirements: 11.7, 17.2, 17.3, 17.4_

- [x] 10. Checkpoint C: conformance and Host compatibility
  - Depends on: task 9.
  - [x] 10.1 `contract:verify` against the development stores.
    - Required: `predict_churn.advertised` is the only FAIL; all checks of the three tools, `auth.*`, `connect` and `host_client` PASS.
    - Record each WARN with its reason.
    - _Requirements: 12.2_
  - [x] 10.2 Host SDK output-schema check (design 10): throw-away ES module in `%TEMP%`, `Client.callTool` for each Registered_Tool, secret never printed. On a refused schema: stop and report (requirement 10.4).
    - _Requirements: 10.3, 10.4_
  - [x] 10.3 Record P4-08 as Blocked by P5-09 in `TASK_BREAKDOWN.md`, with the verifier summary.
    - _Requirements: 12.3_
  - [x] 10.4 Invariants, full Quality_Gate, development smoke, `check_consistency --profile dev`. `PROGRESS_LOG.md`. Commit.
    - _Requirements: 14.1, 14.2, 14.3, 14.5, 15.2_
  - [x] 10.5 Report Checkpoint C to the Project Owner before any `datamind_host` write.
    - _Requirements: 13.1_

- [x] 11. P4-09 Live Host multi-tool run
  - Depends on: task 10; UI-6 answered.
  - [x] 11.1 Read-only pre-inspection: the Host fingerprint, row counts and `npx prisma migrate status` (design 12.1). Record them.
    - _Requirements: 13.1_
  - [x] 11.2 Generate the seed secrets file with a current-user-only ACL (design 12.2). Run `npm run db:seed` with the variables in its process environment only; capture the output to a file and scan it before showing it. Record the created accounts (emails and roles only).
    - _Requirements: 13.2, 13.3, 15.2_
  - [x] 11.3 Start Python and the Host (background processes, `host/.env` unchanged), check readiness, log in as the analyst, ask the question (design 12.3) and record `meta` and the trace. Optionally run the VIEWER negative check.
    - _Requirements: 13.4, 13.5_
  - [x] 11.4 Read-only post-checks (design 12.4):
    - session and audit rows (tool names, statuses, counts);
    - structure fingerprint unchanged;
    - row deltas;
    - `check_consistency --profile dev` all 0;
    - `status.ps1 -Verify` 31.
    - Stop both processes.
    - _Requirements: 13.6, 13.7, 13.8_
  - [x] 11.5 `PROGRESS_LOG.md` with all evidence and no password. P4-09 Completed. Commit and follow-up.
    - _Requirements: 17.2, 17.3, 17.4_

- [x] 12. Phase 4 final report and stop
  - Depends on: task 11.
  - [x] 12.1 Final Quality_Gate, destructive suite, development smoke and the invariants. Recompute progress with the progress helper. The expected figure is 142/306 (46.4%) if all eight tasks are Completed; record the real figure.
    - _Requirements: 18.1_
  - [x] 12.2 Report to the Project Owner: evidence, commits, P4-08 Blocked by P5-09, open risks. Update `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md` and `PROGRESS_LOG.md`. Commit.
    - _Requirements: 18.1, 18.2_
  - [x] 12.3 Stop. No Phase 5 work.
    - _Requirements: 18.3_

## Task Dependency Graph

The order is sequential. Documented task ids are in brackets.

```mermaid
flowchart TD
    T1["1 Start + spec (Checkpoint A)"] --> T2["2 (P4-01)"]
    T2 --> T3["3 (P4-02)"]
    T3 --> T4["4 (P4-03)"]
    T4 --> T5["5 Checkpoint B"]
    T5 --> T6["6 (P4-04)"]
    T6 --> T7["7 (P4-05)"]
    T7 --> T8["8 (P4-06)"]
    T8 --> T9["9 (P4-07)"]
    T9 --> T10["10 Checkpoint C"]
    T10 --> T11["11 (P4-09)"]
    T11 --> T12["12 Final report"]
    P509["P5-09 (Phase 5)"] -.-> P408["P4-08 Blocked"]
    T10 -.-> P408
```

Documented dependencies that this order respects:

- P4-02 and P4-03 after P4-01, P2-06, P3-09 and P3-10.
- P4-04 and P4-05 after P4-01.
- P4-06 after P4-02.
- P4-07 after P4-02 to P4-06.
- P4-09 after P2-08 and P4-07.
- P4-08 after P4-07 and P5-09, so it is not reached in Phase 4.

## Notes

- "Ask the Project Owner" steps (1.6, 10.5 and the UI items) are questions to answer before the step. They are not assumptions.
- Nothing writes to `datamind_business` or `datamind_activity`. The only Host-database writes are those of task 11, through the Host's own code paths (OD-5).
- Throw-away scripts used for probes and the Host SDK check live in `%TEMP%` and are never committed.

## Coverage

### Requirement to task

| Requirement | Subject | Tasks | P4 id |
|---|---|---|---|
| 1 | Start, branch, baseline | 1 | (kickoff) |
| 2 | Contract models | 2 | P4-01 |
| 3 | Composition and async bridge | 3 | P4-02 |
| 4 | `get_customer_metrics` | 3 | P4-02 |
| 5 | `search_activity_logs` | 4 | P4-03 |
| 6 | `retrieve_domain_context` | 6 | P4-04 |
| 7 | Resources | 7 | P4-05 |
| 8 | Validation, limits, errors | 3, 8 | P4-06 |
| 9 | Access control | 3, 7, 9 | P4-02, P4-05, P4-07 |
| 10 | Schemas and Host compatibility | 9, 10 | P4-07 (and Checkpoint C) |
| 11 | Python tests | 3, 4, 6, 7, 9 | P4-07 (built up from P4-02) |
| 12 | Verifier and P4-08 status | 5, 10 | P4-08 (Blocked) |
| 13 | Live Host run | 11 | P4-09 |
| 14 | Preservation | 3, 4, 5, 10, 12 | all |
| 15 | Security and privacy | 3, 6, 7, 10, 11 | all |
| 16 | Dependencies | 1.4, 9 | all |
| 17 | Local Git workflow | every commit step | all |
| 18 | Final report and stop | 12 | (close) |

### Acceptance check (TASK_BREAKDOWN.md) to requirement criteria

| P4 id | Documented acceptance check | Requirement criteria |
|---|---|---|
| P4-01 | Models refuse extra keys and mirror every v1.1.0 name, enum, range, length and pattern; a test validates sample outputs against the contract JSON | 2.1 to 2.9 |
| P4-02 | Every filter, the date window, default limit 20 and an empty result give valid output; `customer_id` order; email masked; VIEWER access works | 3.1 to 3.6; 4.1 to 4.9; 9.2 |
| P4-03 | ADMIN and DATA_ANALYST succeed; VIEWER gets `FORBIDDEN_ROLE`; `returned == len(events)`; full-match `event_counts`; unknown customer empty | 5.1 to 5.7; 9.2 |
| P4-04 | At most five strict matches per topic, from the curated files only | 6.1 to 6.9 |
| P4-05 | Three URIs with the D4 MIME types; model metadata `not_trained` until P5-07 | 7.1 to 7.7; 9.3 |
| P4-06 | Boundary validation, limits, `{code, message}` with `isError`, `TOOL_FAILED` for database failures with internal log only; masking not re-implemented | 8.1 to 8.8 |
| P4-07 | pytest covers every tool and resource, the RBAC matrix, semantic rules and failure mapping | 9.1 to 9.5; 10.1 to 10.4; 11.1 to 11.7 |
| P4-08 | `contract:verify` exits 0 with all four tools advertised | 12.1 to 12.3 (Blocked by P5-09; Checkpoint C evidence only) |
| P4-09 | Live question uses `get_customer_metrics` then `search_activity_logs`; `demoFallbackMode` false; session and audit rows; both tools in the trace | 13.1 to 13.8 |
| all | Contract frozen, Phases 1 to 3 preserved, security, W-08, report | 1, 14, 15, 16, 17, 18 |

## Implementation notes (Phase 4 completion, 2026-12-24)

Executed as one continuous cycle on the Project Owner's instruction of 2026-12-24 (Phase 4 master prompt), which also gave the Checkpoint A approval (task 1.6) and decided UI-1 to UI-8. Every task was tested and committed locally (W-08).

| Task | Id | Commit |
|---|---|---|
| 1 Start, baseline, report, spec | kickoff | `d4e621a`, `fe2a52e`, `781bb02`, `710fc02` |
| 2 | P4-01 | `af69e37` |
| 3 | P4-02 | `3232dbd` |
| 4 | P4-03 | `3207ede` |
| 5 Checkpoint B | | `0538d88` |
| 6 | P4-04 | `b77f291` |
| 7 | P4-05 | `5dc0e35` |
| 8 | P4-06 | `f81c714` |
| 9 | P4-07 | `e1e6aec` |
| 10 Checkpoint C (P4-08 recorded Blocked by P5-09) | | `86f2918` |
| 11 | P4-09 | `31c1eea` |
| 12 Final gate and records | | this commit |

Deviations and findings, recorded rather than hidden:

- **Follow-up SHA commits.** These were folded into the next task's commit: each `PROGRESS_LOG.md` entry names the previous work commit. This was done to keep the history short; no information is lost.
- **Error-message defect.** An unknown argument name was echoed in validation messages. It was found by a P4-02 test and fixed: unknown keys now show as `<field>`.
- **mypy override.** `[mypy-jsonschema.*] ignore_missing_imports = True` was added because `jsonschema` has no type information and the stub package would be an unapproved dependency. It is test-only.
- **Requirement 13.6 run count.** The requirement expected one session and two audit rows. The live script ran four times as DATA_ANALYST (three stopped at an over-broad `_id` check after a successful answer), plus once as VIEWER. The Host therefore holds 5 sessions and 9 audit rows, all `COMPLETED` or `SUCCESS`. The latest analyst session holds exactly the two tool rows.
- **Uncaptured logs.** The Python and Host console logs of the P4-09 run were not captured to a file for a credential scan before the processes stopped.
