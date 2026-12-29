# External sources: troubleshooting

Errors carry a fixed code and, for source checks, a reason (`details.reason`). Messages never contain hosts, SQL, driver text or credentials.

| Code (HTTP) | Reason | What it means | What to do |
|---|---|---|---|
| `SOURCE_STORAGE_UNAVAILABLE` (503) | | Python has no `DATA_SOURCE_MASTER_KEYS`, or a Host guard trigger is missing or disabled (readiness shows `dataSourceGuards` down) | Configure the keys and restart Python; re-apply migration `20261228100000_eds_external_data_sources` if a trigger is missing |
| `SOURCE_CHECK_FAILED` (422) | `not_read_only` | The login can write, create or administer | Create a read-only login ([credentials guide](external-source-credentials.md)) |
| | `auth_failed` | Wrong user name or password | Rotate the credential |
| | `unreachable`, `timeout` | No answer within the connect timeout | Check the host, port and firewall |
| | `tls_required`, `tls_failed` | TLS off for a remote host, or the certificate does not verify | Enable TLS; install the CA bundle and set its id |
| | `egress_refused` | The address is outside the egress policy (private range not in `DATA_SOURCE_ALLOWED_CIDRS`, metadata or link-local address, MongoDB host name without the attestation, loopback without the test flag) | Fix the address or the operator settings |
| `MAPPING_INVALID` (422) | `details.codes` | The mapping does not fit the discovery | Rediscover after schema changes; fix the listed fields |
| `SEMANTIC_VALIDATION_ERROR` (422) | | Activation without a passing validation or test, or a mapping discovered on another database | Validate and test the mapping version, then activate |
| `FORBIDDEN_SOURCE` (403) | | The user holds no grant for the source (also for unknown ids) | Grant the role or user |
| `SOURCE_DISABLED` (403) | | The source is disabled | Enable it (it is re-checked) |
| `SOURCE_UNAVAILABLE` (503) | `not_active`, a check status | The source is not active, or Python could not load it | Activate it; check `/internal/v1/sources/health` and the Python log |
| `SOURCE_ACTIVE` (409) | | Removing an active source | Disable it first |

## In the Workspace

- **"The data source is not loaded"** in a tool step: Python restarted or evicted the source. The Host pushes it again and retries once; if the step still fails, check that Python has the same master keys as when the credential was sealed.
- **"cannot be answered … Nothing was estimated"**: the mapping lacks the data (see the missing fields) or the period is outside the history. Extend the mapping or ask for a period inside `history`.
- **Only the offline rule engine answers**: AI processing is off for the source (default). An administrator can allow it on the source page.
- **The customer or activity tool is not offered** on an external source: its mapping or data does not satisfy Legacy_Profile. The validation report lists each reason under Warnings ([mapping guide](external-source-mapping.md#legacy_profile-the-customer-and-activity-tools-on-your-source)); a call anyway is refused with `UNKNOWN_TOOL` "… does not satisfy Legacy_Profile; use analyze_metric". `predict_churn` is never offered for an external source.
- **A customer or activity step fails with "The tool failed"** on a Legacy_Profile source: a row changed since validation and no longer converts (for example a new unmapped region). Validate the mapping again; nothing was estimated or read from internal data.
- **`capacity`**: more concurrent questions on one source login than its `poolMaxSize` (1 to 5) for longer than the connect plus query timeout, or more rows than the Legacy_Profile read caps.

## Connection model and measured limits (local)

Python opens one short-lived, egress-checked connection per tool call and closes it afterwards; there is no long-lived pool. A rotation, disable or egress change applies to the next call, and nothing is shared between sessions. Open connections per source login are bounded by its `poolMaxSize`; a caller waits for a free slot up to the connect plus query timeout and then gets `capacity`.

Measured on the development machine with the external test stores (`server/tests/integration/test_it_connections.py`, Windows, local PostgreSQL 16 and MongoDB, 200 customers):

| Measurement | Result |
|---|---|
| PostgreSQL connect, checks and close | median 40 ms, p95 44 ms (10 runs) |
| MongoDB connect, `hello` member check and close | median 503 ms, p95 504 ms (10 runs); about 470 ms of it is PyMongo's client close (monitor threads), the query itself takes about 1 ms |
| One `analyze_metric` (customers by plan tier), PostgreSQL, sequential | median 67 ms, p95 82 ms (10 runs) |
| 24 concurrent `analyze_metric` calls, two sources, `poolMaxSize` 2 | all correct and identical; never more than 2 open connections per login; wall time 3.1 s; per call median 454 ms, p95 2.96 s (queueing for a slot) |
| Exhaustion (`poolMaxSize` 1, connect 1 s + query 0.5 s) | second caller refused with `capacity` after 1.5 s; works again once the slot is free |
| Unreachable port (connect timeout 2 s) | `unreachable` after 2.0 s; other sources unaffected |
| Query timeouts | PostgreSQL `statement_timeout` and MongoDB `maxTimeMS` both end with the fixed code `timeout`; slot released, connection closed |
| Cleanup | `pg_stat_activity` shows no DataMind source connection after every test |
| Rotation and disable during queries | running calls on the old connection version finish; after retire every version answers "The data source is not loaded" |

These are single-machine figures for a small dataset, not a capacity claim. MongoDB's per-call cost is dominated by client shutdown; a per-source, per-connection-version client with the egress checks re-run would remove it, and is not built.

## Checks for operators

- `npm run contract:verify -- --url http://localhost:8010/mcp` (in `host/`) checks the MCP 1.3.0 contract, including malformed `dms` refusal and the `outside_history` path.
- `GET /api/v1/health/ready` lists `dataSourceGuards`.
- Python logs name the source id and versions on load, never settings or credentials.
