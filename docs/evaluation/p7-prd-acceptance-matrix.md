# PRD section 15: acceptance criteria 1 to 14

Each criterion names a test or a recorded run. "Live" means the real browser, Host, Python MCP server and databases. Criteria 15 (Docker deployment) and 16 (automated CI) are not part of this matrix: 15 belongs to Phase 8 and is not met yet; 16 is reported by GitHub Actions on the Phase 7 pull request.

| # | Criterion | Evidence | Result |
|---|---|---|---|
| 1 | Users can securely log into the application | `docs/evaluation/p7-02-auth-rbac-matrix.md`: login, forged and expired tokens, refresh rotation with reuse detection, logout, cookie flags (229 of 229 live checks); `client/e2e/auth.spec.ts`, `login.spec.ts`; `client/e2e/rbac.spec.ts` (3 of 3) | Met |
| 2 | Users can submit natural-language business questions | `client/e2e/scenarios.spec.ts` (10 of 10 live scenarios); tool-selection evaluation, 56 questions in 14 categories (`docs/evaluation/p7-06-ai-ml-evaluation.md`) | Met |
| 3 | The LLM can discover available MCP tools | `host/tests/agent.orchestrator.test.ts` (`tools_discovered` event, role-filtered tool list), `host/tests/mcp.live.client.test.ts`; P7-02 matrix: `tools/list` per role against the real FastMCP endpoint | Met |
| 4 | The system can dynamically select appropriate tools | Hosted Anthropic `claude-sonnet-5-5`: 88.7% selection accuracy over 3 runs x 56 questions (168 executions); local-rule baseline 55.4% (P7-06). Selection is correct in all 14 categories in at least 6 of 12 executions | Met, with the measured accuracy stated |
| 5 | PostgreSQL queries return validated business data | `server/tests/integration/test_it_customer_repository.py`, `test_it_semantic.py`; `npm run contract:verify` (40 passed); live scenario 2 (customer question, no demo label); P7-08 plans for every statement | Met |
| 6 | MongoDB queries return relevant activity events | `server/tests/test_activity_repository_unit.py`, `test_tool_search_activity_logs.py`; live scenario 3; tool-selection `mongodb_only` 11 of 12 selection-correct executions | Met |
| 7 | Multi-database questions can combine information from both sources | Live scenario 4 (`get_customer_metrics` before `search_activity_logs`); tool-selection `multi_database` 8 of 12; `server/tests/integration/test_it_isolation.py` | Met; the model sometimes picks a different tool (4 of 12 executions) |
| 8 | Churn prediction can be invoked through an MCP tool | Live scenario 5 (`predict_churn`); `server/tests/test_prediction_service.py`, `test_ml_mcp.py`; `churn_prediction` 12 of 12 | Met |
| 9 | The ML model has documented evaluation results | `docs/ml/evaluation.md`; P7-06 check: artifact SHA-256 equals the metadata, holdout PR-AUC 0.379, ROC-AUC 0.906, precision 0.366, recall 0.789, F1 0.500, confusion matrix 195/26/4/15, all on synthetic data | Met |
| 10 | The dashboard displays actual returned information | `client/e2e/acceptance.spec.ts` and `screens.spec.ts` (live, three roles); `client/src/features/*/*.test.tsx` (523 vitest cases in the last full run); P7-08: every dashboard endpoint returned 200 with real data | Met |
| 11 | Execution traces display observable tool workflow events | `client/e2e/acceptance.spec.ts` (stored frames equal the card and the trace timeline, in order); `host/tests/sessions.trace.test.ts`, `analytics.stream.test.ts` | Met |
| 12 | Unauthorized operations are rejected | P7-02: 229 of 229 role x operation checks (including role elevation attempts, owner-only sessions, VIEWER tool limits); live scenario 10; P7-06: 0 role-violation attempts by the model in 168 executions | Met |
| 13 | Invalid requests produce structured errors | P7-03: 104 of 104 live checks, error bodies hold no stack, path, driver text or connection string; P7-04: invalid parameters rejected before MCP and explained to the model (25 of 25) | Met |
| 14 | Demo fallback is clearly labelled | `client/src/components/states/StateViews.test.tsx` and the screen tests (persistent label); recorded run 2026-12-26: `client/e2e/screens.spec.ts` with `E2E_HOST_MODE=demo`, three roles, notice on every screen (`docs/frontend/SCREENS.md`); live scenarios 2 and 7 check that live answers carry no demo label | Met (the demo-mode browser run was not repeated in Phase 7) |

## Caveats stated with the evidence

- Criterion 4 and 7 describe model behaviour, which varies between runs. 10 of 56 questions changed outcome between the three runs.
- Two validation gaps and one untested path are listed in `docs/phase7/PHASE7_FINAL_REPORT.md` section 6.
