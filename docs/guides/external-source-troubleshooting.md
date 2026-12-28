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
- **The four original tools are not offered** on an external source: by design in this release; the semantic tools answer instead.

## Checks for operators

- `npm run contract:verify -- --url http://localhost:8010/mcp` (in `host/`) checks the MCP 1.3.0 contract, including malformed `dms` refusal and the `outside_history` path.
- `GET /api/v1/health/ready` lists `dataSourceGuards`.
- Python logs name the source id and versions on load, never settings or credentials.
