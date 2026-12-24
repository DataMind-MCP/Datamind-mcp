# Churn model feature allowlist (Feature_Schema `fs-1`)

Status: candidate allowlist documented in P5-01; implemented by the shared Feature_Builder in P5-02 (`server/app/ml/features.py`, `FEATURES`). `server/tests/test_ml_features.py` checks that the table below equals the code, row by row (order, name and kind). All data is synthetic (D8).

## Rules for every feature

- **Cut-off.** A feature row is built at one cut-off date `d`: `T` = 2026-09-24 for training, `A` = 2026-12-23 for serving. The same function builds both (OD-P5-2).
- **Time boundary.** Only rows dated on or before `d` are read (D8 control 1): customers who signed up by `d`, subscriptions with `start_date <= d`, transactions and events before the end of `d` (UTC). A subscription's `end_date` or `cancelled_at` later than `d` is read as NULL; it is used only by the Active_Predicate at `d`, which that leaves unchanged.
- **Windows.** "90-day" and "30-day" windows end on and include `d` (`status_rules.Windows`).
- **Active subscription.** The row active on `d` with the highest `start_date`, then the highest numeric id (`status_rules.active_subscription`). Every scorable customer has one.
- **Short history (OD-P5-13).** Windows count what exists; nothing is scaled up. `history_days` and `short_history` tell the model how much history there is.
- **Missing values.** Only the two features marked "NaN when ..." can be missing. The pipeline imputes the training median and adds a missing indicator for any feature that was missing during fitting.
- **Never used** (OD-P5-3, D8 control 2): `customers.status`, `customers.churned_at`, every `customer_metrics` column (all dated `A`), `rule_churn_risk`, `churn_predictions`, the label, customer ids, names and emails, `billing_update` events with `billing_action = cancelled`, and every row dated after `d`.

## Allowlist

| # | Feature | Kind | Source | Logic | Time boundary | Missing | Leakage assessment |
|---:|---|---|---|---|---|---|---|
| 1 | `segment` | categorical | `customers.segment` | plan tier, one-hot over `starter`, `growth`, `enterprise` | drawn once at signup; never updated | never | none: fixed before `d` |
| 2 | `industry` | categorical | `customers.industry` | one-hot over the seven contract industries | drawn once at signup | never | none: fixed before `d` |
| 3 | `region` | categorical | `customers.region` | one-hot over the four contract regions | drawn once at signup | never | none: fixed before `d` |
| 4 | `seats` | numeric | `customers.seats` | seat count | drawn once at signup | never | none: fixed before `d` |
| 5 | `history_days` | numeric | `customers.created_at` | `d - created_at` in days | signup on or before `d` | never | none |
| 6 | `short_history` | numeric | `customers.created_at` | 1 when `history_days < 90`, else 0 | as above | never | none |
| 7 | `tenure_months` | numeric | `customers.created_at` | `status_rules.tenure_months(created_at, None, d)` (whole months) | as above; `churned_at` is not used | never | none |
| 8 | `contract_months` | numeric | `subscriptions.term_months` | term of the active subscription | `start_date <= d` | never | none: set when the row starts |
| 9 | `monthly_price` | numeric | `subscriptions.monthly_price` | price of the active subscription | `start_date <= d` | never | none: set when the row starts |
| 10 | `days_to_renewal` | numeric | `subscriptions.start_date`, `term_months` | days from `d` to `start_date + term_months` (calendar months), at least 0 | `start_date <= d`; `end_date` and `cancelled_at` not used | never | none: the renewal date follows from the start and the term, both known at `d` |
| 11 | `purchase_count` | numeric | `transactions` | completed transactions | dated `<= d` | never | none |
| 12 | `total_spending` | numeric | `transactions.amount` | sum of completed amounts | dated `<= d` | never | none |
| 13 | `failed_payments_90d` | numeric | `transactions.transaction_status` | failed transactions in the 90-day window | dated `<= d` | never | none |
| 14 | `failed_payment_share` | numeric | `transactions.transaction_status` | failed / all transactions | dated `<= d` | NaN when no transaction | none |
| 15 | `downgrades_90d` | numeric | `activity_events` `billing_update` | `downgraded` events in the 90-day window | dated `<= d` | never | none: `cancelled` events are skipped |
| 16 | `support_tickets_90d` | numeric | `activity_events` `support_ticket` | tickets in the 90-day window | dated `<= d` | never | none: recomputed at `d`, not read from `customer_metrics` |
| 17 | `high_priority_tickets_90d` | numeric | `support_ticket` `metadata.priority` | tickets with priority `high` in the 90-day window | dated `<= d` | never | none |
| 18 | `logins_30d` | numeric | `activity_events` `login` | logins in the 30-day window | dated `<= d` | never | none |
| 19 | `last_login_days` | numeric | `activity_events` `login`, `customers.created_at` | `status_rules.last_login_days(d, last login, signup)` | dated `<= d` | never (signup fallback) | none: recomputed at `d` |
| 20 | `usage_score` | numeric | `activity_events` (five usage types) | `status_rules.usage_score` of the weighted 30-day points | dated `<= d` | never | none: recomputed at `d` |
| 21 | `feature_usage_30d` | numeric | `activity_events` `feature_usage` | events in the 30-day window | dated `<= d` | never | none |
| 22 | `days_since_last_activity` | numeric | `activity_events` | `d -` date of the latest event | dated `<= d`; `cancelled` events skipped | NaN when no event | none |

## Not included

- Rule_V1 at `d` (`status_rules.rule_v1`) is a comparison baseline in P5-03, not a feature: its inputs are already features 16, 19 and 20.
- `subscription_type` duplicates `contract_months`.
- Event counts for `page_view`, `dashboard_view`, `report_export` and `api_call` enter through `usage_score`.
