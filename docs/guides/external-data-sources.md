# External data sources: user and administrator guide

DataMind can answer questions over an external PostgreSQL, Supabase PostgreSQL or MongoDB database in addition to its internal dataset. An administrator connects the database with a read-only login and maps its tables to DataMind's business concepts. Users then choose the source in the AI Workspace.

Related guides: [credentials](external-source-credentials.md), [mapping](external-source-mapping.md), [troubleshooting](external-source-troubleshooting.md). Design record: `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md`.

## For users

1. Open **AI Analytics** (the Workspace). The **Data source** list shows the internal dataset and the external sources an administrator granted to your role or account.
2. Choose a source, then ask a question, for example "What was our revenue by month?" or "How many customers per plan tier?".
3. Every answer says where it came from: "External source: <name>" with the mapping version and the as-of time, or "DataMind internal dataset". Recent sessions show the same label.

What to expect on an external source:

- Answers are aggregates (counts, sums, monthly series, segment comparisons). Individual customer records (masked emails, shortened contact names) and one account's activity are listed only when the source's mapping is a validated Legacy_Profile ([mapping guide](external-source-mapping.md#legacy_profile-the-customer-and-activity-tools-on-your-source)); those answers come from that source, never from the internal dataset.
- When the source does not hold the data a question needs, the answer says so and names what is missing; nothing is estimated. A period outside the source's history is refused the same way.
- Churn prediction is not available for external sources (the model was trained on the internal dataset only).
- If the administrator has not allowed AI processing for the source, answers come from the offline rule engine and no value is sent to a hosted AI provider. The source list says which applies.
- The Host checks your access and the source status for every question. A disabled or removed source, or a withdrawn grant, is refused with a clear message.

## For administrators

Settings live under **Data Sources** (ADMIN only). The internal databases stay at the top; external sources are below.

1. **Add source**: choose the type, enter the structured connection settings and the password of a dedicated read-only login ([credentials guide](external-source-credentials.md)). The password is sent once, sealed by the Python server and never shown again. The connection is inspected first: a login that can write, or a connection that fails TLS or the egress policy, is refused and nothing is stored.
2. **Discover**: reads the catalogue (PostgreSQL) or samples field names and types (MongoDB). Values are never stored. **Preview** shows at most 10 masked rows of one relation and is not stored.
3. **Map**: link business concepts (customer, subscription, transaction, payment, activity event) and their fields to tables or collections ([mapping guide](external-source-mapping.md)).
4. **Validate** and **Test**: validation lists blocking issues, warnings, the capabilities the mapping supports and whether it is a **Legacy_Profile** (the customer and activity tools can answer from it; set **Latest supported date** and map every required field, or derive the churn band with Rule_V1); the test runs one bounded read per capability.
5. **Activate** the connection and mapping versions that passed. Running questions keep the versions they started with.
6. **Grants**: choose the roles or users who may select the source (ADMIN always may).
7. **AI processing**: off by default. Before turning it on, read the notice: it names the active AI provider and states that aggregated values from this source will be sent to it.
8. **Rotate** the credential (a new connection version; the old ciphertext is purged), **Disable**, **Enable** (re-checked) or **Remove** (only when disabled; the history and audit rows stay).

Every change is recorded in the administrator audit log without any secret.

## Running it locally

- Python needs `DATA_SOURCE_MASTER_KEYS` (one or more `v<n>:<base64 32 bytes>` entries) in the git-ignored `server/.env`; without it sealing and loading fail closed.
- Test databases on this machine need `APP_ENV=development` (or `test`) and `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true`; the flag is refused in production.
- Private network addresses need `DATA_SOURCE_ALLOWED_CIDRS`; MongoDB host names need `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true` and an operator-level egress restriction.
- Start order after a change: Python first, then the Host (a Host must never route to a Python without `/internal/v1/sources/load`).
