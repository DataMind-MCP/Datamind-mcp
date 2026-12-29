# P7-04 Timeout and failure behaviour

All results are deterministic (fake model, fake MCP client over the mock data, no network, no provider calls, no database stopped). Host: `host/tests/faults.matrix.test.ts`, 25 of 25 pass. Python: 267 passed, 7 skipped across the seven existing suites listed below.

## Host agent loop

| Fault | Outcome | Trace / audit | Model told |
|---|---|---|---|
| MCP tool execution failed (database error behind the tool) | run continues, recovers | `error` / `error` | code `MCP_TOOL_EXECUTION_FAILED`; internal reason, stack and driver names not included |
| MCP tool timeout | run continues | `timeout` / `timeout` | `MCP_UPSTREAM_TIMEOUT` |
| Tool result outside the contract | run continues | `error` / `error` | `INVALID_TOOL_RESULT` |
| Failed call, then successful retry | both traced, final answer | `error`, `success` | yes |
| MCP server unavailable mid-call | run ends, 503 `MCP_UNAVAILABLE` | `error` | no (not a tool error) |
| Bug inside the MCP client (TypeError) | run ends, not reported as a tool error | | no |
| MCP unhealthy before the run (`assertReady`) | 503 `MCP_UNAVAILABLE`, zero model calls | | |
| LLM timeout | 504 `LLM_UPSTREAM_TIMEOUT`, no tool executed | | |
| LLM HTTP 500, HTTP 429, invalid JSON, empty completion | 502 `LLM_UPSTREAM_ERROR`, no tool executed | | |
| LLM not configured | 503 `LLM_NOT_AVAILABLE` | | |
| LLM fails after one good tool call | error code returned, the executed call stays audited | `success` | |
| Model never gives a final answer | `AGENT_MAX_STEPS_EXCEEDED` after exactly `maxSteps` model calls | | |
| Audit store down, `AUDIT_STRICT` on | run ends before the result reaches the model (`AuditUnavailableError`) | | |
| Audit store down, `AUDIT_STRICT` off | run completes | | |
| Invalid parameters (limit 500, injection text in `metric`, empty `customer_ids`, missing `user_id`) | rejected before MCP, run recovers | `invalid` / `invalid` | `INVALID_TOOL_ARGUMENTS` or `INJECTION_DETECTED` |
| Empty result | successful result, not an error | `success` | |
| Session status for LLM timeout, MCP unavailable, max steps | `failed` with the error code | | |

Overall deadline, client disconnect and shutdown abort are covered by the existing `agent.orchestrator.test.ts` (M2-3, M2-6).

## Python service, database and model

| Fault | Existing test |
|---|---|
| Corrupt pickle with a matching checksum is refused | `test_ml_artifact.py` |
| No model loaded: every prediction uses the rule engine and says so | `test_internal_api.py::test_without_a_model_everything_is_rule` |
| Prediction call budget exceeded gives a timeout | `test_internal_api.py::test_the_call_budget_gives_a_timeout` |
| Database connect and statement timeouts, pool limits, read-only session | `test_connections.py`, `test_connection_limits.py` |
| External data source errors do not leak connection details | `test_datasources_errors.py` |
| MCP boundary errors | `test_mcp_boundary.py` |

## Not run

No real PostgreSQL, MongoDB or Python outage was induced against the running stack, because stopping the user's databases was out of scope. Database failure is represented by the tool-level fault above and the Python connection tests.
