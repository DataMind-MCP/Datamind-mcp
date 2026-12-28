# External sources: mapping guide

A mapping tells DataMind where each business field lives in your database. It never contains SQL or pipelines: DataMind compiles fixed, parameterized queries from it. The exact schema is `MappingDocument` in `docs/contracts/rest-api-contract.json`.

## Concepts and fields

| Concept | Fields (all optional except where a capability needs them) |
|---|---|
| `customer` (required) | `company_name`, `contact_name`, `contact_email` (mark `pii`), `plan_tier`, `industry`, `region`, `status`, `signup_at`, `seats`, `churned_at`, `last_login_at`, `usage_score`, `support_tickets_90d`, `churn_risk` |
| `subscription` | `start_at`, `end_at`, `monthly_price`, `term_months`, `status`, `subscription_type` |
| `transaction` | `amount`, `occurred_at`, `status`, `subscription_id` |
| `payment` | `amount`, `paid_at`, `status`, `method` |
| `activity_event` | `event_type`, `occurred_at` |

Every concept other than `customer` needs `relationships.customer.path`, the column or field holding the customer key. A field path is a column name, or a dotted path for MongoDB (`plan.label`, `money.cents`).

## Value maps, money and time

- **Value maps** translate your labels to DataMind values, for example `{"Basic": "starter", "Pro": "growth", "Ent": "enterprise"}` for `plan_tier`. Targets must be DataMind values (see the `ENUM_TARGETS` list in the validator). Values without a mapping are reported as `unmapped_values` with their count and counted in each answer's coverage; they are never guessed.
- **Money**: `"scale": 100` for amounts stored in cents. `currency` is the document's ISO code.
- **Time**: `asOf.timeZone` (for example `UTC`, `Europe/Berlin`), the timestamp fields, and the history boundaries `earliest`, `latest` and `maxRangeDays` (at most 365). Questions outside the boundaries return `outside_history`.
- **As-of policy**: `request_time` (the time of the question) or `mapped_field` (a field holding the snapshot time).

## Capabilities

| Capability | Needs |
|---|---|
| `customer.list`, `customer.segment_compare` | customer key; a segment field (`plan_tier`, `region`, `industry` or `status`) for comparisons |
| `revenue.by_period`, `transaction.analysis` | `transaction.amount` and `transaction.occurred_at` (or `payment.amount` and `payment.paid_at`) |
| `subscription.mrr` | `subscription.monthly_price` and `subscription.start_at` (`end_at` and `status` optional) |
| `activity.trend`, `support.trend` | `activity_event.event_type` and `occurred_at`; support needs a value mapped to `support_ticket` |
| `churn.prediction` | never for external sources |

Filters and groupings that join customer fields work only when both concepts live in the same database.

## Example (PostgreSQL, schema `crm`)

```json
{
  "mappingSchema": 1,
  "asOf": { "policy": "request_time", "field": null, "timeZone": "UTC",
            "timestampFields": ["transaction.occurred_at"],
            "history": { "earliest": "2024-12-01", "latest": "2026-12-23", "maxRangeDays": 365 } },
  "currency": "USD",
  "concepts": {
    "customer": { "relation": { "schema": "crm", "name": "clients" }, "primaryKey": "client_ref",
                  "fields": { "plan_tier": { "path": "tier", "type": "enum",
                                             "valueMap": { "Basic": "starter", "Pro": "growth", "Ent": "enterprise" } } } },
    "transaction": { "relation": { "schema": "crm", "name": "invoices" }, "primaryKey": "invoice_no",
                     "relationships": { "customer": { "path": "client_ref" } },
                     "fields": { "amount": { "path": "total_cents", "type": "money", "scale": 100 },
                                 "occurred_at": { "path": "paid_on", "type": "timestamp" } } }
  }
}
```

For MongoDB, set `"schema": null` and use the collection name and dotted paths. The integration tests (`server/tests/integration/test_it_semantic.py`) map the same business data stored three ways (DataMind's own tables, the `crm` schema above, and nested MongoDB documents) and check that revenue by month, customers per tier and MRR agree with direct SQL.

## Validation report

- **Blocking** (activation refused): unknown relation or field, missing primary key or required field, type mismatch, duplicate or malformed keys, invalid timestamps.
- **Warnings**: unmapped values, null values, orphan rows (a child row whose customer is missing), PII not flagged.
- **Unverified**: checks that could not run within their bounds.

Run **Test** after validation: one bounded aggregate per capability (`ok`, `failed` or `skipped`). Activation needs a passing validation, a test and a fresh read-only inspection.

## Legacy_Profile: the customer and activity tools on your source

`analyze_metric` and `describe_data_source` work on any validated mapping. The two original data tools, `get_customer_metrics` and `search_activity_logs`, return strict result shapes (MCP 1.2.0, unchanged): every customer field and enum is required. They are offered for an external source only when its mapping **and its data** supply every input of those results (P9-21). Otherwise they are not offered for that source, the report says why, and metric analysis stays available. `predict_churn` is never offered for an external source.

| Concept | Required for Legacy_Profile |
|---|---|
| `customer` | `company_name`, `contact_name` (text), `contact_email` (`email`; masked as `p***@example.com`), `industry`, `plan_tier`, `region`, `status` (enums, every source value mapped to a DataMind value), `signup_at` and `last_login_at` (date or timestamp; a null last login counts from the signup date, as for the internal data), `seats` and `support_tickets_90d` (integers), `usage_score` (number, 0 to 100), `churn_risk` (an enum field, or the derivation `{"derive": "rule_v1_churn_risk"}`: Rule_V1 over last-login days, support tickets and usage score); `churned_at` optional |
| `subscription` | `monthly_price`, `term_months` (1 to 36), `start_at`, `status`, linked to the customer; `end_at` optional. `monthly_spend` is the price of the latest subscription active on the reference day; `contract_months` is the term of the latest subscription. Customers without a subscription are left out, as in the internal data |
| `activity_event` | `event_type` (every value mapped to one of the nine DataMind event types) and `occurred_at`, linked to the customer. Event `metadata` is not mapped and is returned as `{}` |
| `asOf.history.latest` | required. The reference day is the earlier of today (in the mapping's time zone) and `latest` |

Other derivations (`status_rules`, `tenure_months`, `last_login_days`, `support_tickets_90d`, `usage_score`) are not accepted for Legacy_Profile and are reported as `unverified_check`.

How it is checked:

1. **Validate** runs the static checks above and then converts a bounded sample (5,000 rows per concept) with the same code the tools use. One missing field, wrong type, null, unmapped enum value, bad email, value out of range, duplicate or malformed key makes Legacy_Profile unavailable. Each cause is listed under **Warnings** with the existing issue codes (`missing_required_field`, `type_mismatch`, `unmapped_values`, `null_values`, `invalid_timestamp`, `duplicate_keys`, `unverified_check`, `history_boundary`) and a row count. The report shows **Legacy_Profile: Available** or **Unavailable**.
2. **Every load** of the mapping version into Python (each new question after a restart, rotation or activation) runs the same check again on the current data. The tools are offered only when the stored validation **and** that fresh check both pass.
3. **At query time** a row that does not convert fails the call (`TOOL_FAILED`); no value is guessed and nothing is read from DataMind's internal data. Calls read at most 50,000 customers, 200,000 subscriptions and 20,000 events of one account; more fails closed with `capacity`.

The integration test `server/tests/integration/test_it_legacy.py` stores the internal test dataset in a renamed PostgreSQL schema and in nested MongoDB documents, and checks that both external sources return exactly the internal results of both tools.
