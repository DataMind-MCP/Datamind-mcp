# External sources: creating read-only logins

DataMind refuses a login that can change data. Create a dedicated login per source; never use an owner, `postgres`, `service_role` or administrator account. Replace the names and the password below with your own; use a long random password.

## PostgreSQL

```sql
CREATE ROLE datamind_reader LOGIN PASSWORD '<random password>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE datamind_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE billing TO datamind_reader;
GRANT USAGE ON SCHEMA crm TO datamind_reader;
GRANT SELECT ON crm.clients, crm.contracts, crm.invoices TO datamind_reader;
```

- Grant `SELECT` only on the tables you will map. The inspection refuses table, sequence, schema or database privileges beyond reading, including through inherited roles and `PUBLIC`.
- Remote servers must present a certificate that verifies (`verify-full`). For a private CA, place the bundle in the directory named by `DATA_SOURCE_CA_BUNDLE_DIR` and enter its id as **CA bundle id**.
- A private address (10.x, 172.16-31.x, 192.168.x) is accepted only inside `DATA_SOURCE_ALLOWED_CIDRS`. Metadata and link-local addresses are always refused.

## Supabase PostgreSQL

Copy host, port and user name from the project's **Connect** dialog ([Supabase: Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres)). DataMind accepts these combinations:

| Mode | Host | Port | User name |
|---|---|---|---|
| Direct | `db.<project-ref>.supabase.co` | 5432 | `<role>` |
| Shared pooler, session mode | `aws-<index>-<region>.pooler.supabase.com` | 5432 | `<role>.<project-ref>` |
| Shared pooler, transaction mode | `aws-<index>-<region>.pooler.supabase.com` | 6543 | `<role>.<project-ref>` |
| Dedicated pooler (transaction mode) | `db.<project-ref>.supabase.co` | 6543 | `<role>` |

- Create the role in the SQL editor as above. Built-in roles (`postgres`, `service_role`, `authenticated`, `anon`, `supabase_admin` and similar) are refused.
- In transaction mode DataMind sends no session settings and no prepared statements, as the shared pooler requires; each query runs in its own read-only transaction.
- `verify-full` needs Supabase's root certificate (Database settings → SSL): install it as a CA bundle and enter its id.
- Status: these presets are unit-tested; they have not been run against a live Supabase project in this repository.

## MongoDB

```javascript
use shop
db.createUser({ user: "datamind_reader", pwd: "<random password>", roles: [{ role: "read", db: "shop" }] })
```

- The inspection refuses any write, index, user or administrative privilege.
- Without `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true` (an operator statement that outbound traffic is restricted at the network level), only one host given as an IP address is accepted. `mongodb+srv` is not supported.
- TLS is required for every host except a test database on this machine.

## Rotation

Use **Rotate credential** on the source page: enter the new password (and changed settings, if any). DataMind seals the new credential as a new connection version and purges the previous ciphertext. If the target database is the same, an active source stays active; otherwise it returns to draft and needs a new discovery and mapping.
