# P7-08 Performance and index review

Method: read-only. The real tool services run against the application's read-only runtime logins on the development databases. Every PostgreSQL statement they send is captured and re-run under `EXPLAIN (ANALYZE, BUFFERS)` in a READ ONLY transaction that is rolled back. MongoDB queries use `explain` with `executionStats`. No index was created or changed on a development database, nothing was written, and no row content or connection string is stored.

Tools: `server/evaluation/perf_explain.py` (plans and service-layer latency, 25 calls per workload), `host/tools/evaluation/perfHost.ts` (`npm run eval:perf`, Host REST latency, 25 calls per endpoint after one warm-up), `server/evaluation/perf_index_trial.py` (one candidate index, test database only). Data: `docs/evaluation/data/p7-08-query-plans.json`, `p7-08-host-latency.json`, `p7-08-index-trial.json`.

Dataset size: PostgreSQL customers 2,000, subscriptions 6,870, transactions 15,260; MongoDB `activity_events` 395,311 documents. Single user, warm caches, one local machine. This is a latency review, not a load test.

Run from `server/` with `PYTHONPATH` set to the `server` folder: `.venv\Scripts\python.exe evaluation\perf_explain.py --out <file>.json`.

## Service-layer latency (milliseconds, in process)

| Workload | mean | p50 | p95 | max |
|---|---|---|---|---|
| get_customer_metrics, default | 73.1 | 69.7 | 102.9 | 106.8 |
| get_customer_metrics, limit 50 | 68.0 | 66.1 | 78.5 | 81.1 |
| get_customer_metrics, plan_tier=enterprise | 10.6 | 10.3 | 12.7 | 12.8 |
| get_customer_metrics, status=at_risk and region=apac | 5.7 | 5.6 | 7.6 | 7.9 |
| search_activity_logs, one account | 4.4 | 4.4 | 5.2 | 5.5 |
| search_activity_logs, one account and event type | 4.6 | 4.5 | 5.4 | 5.5 |
| predict_churn, 10 customers | 52.4 | 50.3 | 60.0 | 67.3 |
| dashboard overview, 12 months (4 PostgreSQL statements) | 92.2 | 88.9 | 118.3 | 146.2 |
| activity daily_counts, 30 days (MongoDB) | 285.5 | 281.1 | 339.4 | 353.8 |
| dashboard churn overview, top 10 | 28.5 | 27.0 | 37.0 | 44.0 |

## Host REST latency (milliseconds, through Host, Python and the databases)

| Endpoint | p50 | p95 | max |
|---|---|---|---|
| GET /customers?pageSize=20 | 95 | 157 | 165 |
| GET /customers?pageSize=100 | 112 | 174 | 252 |
| GET /customers?planTier=enterprise&pageSize=20 | 22 | 27 | 27 |
| GET /customers/CUST-0001 | 10 | 16 | 17 |
| GET /customers/CUST-0001/activity | 10 | 11 | 12 |
| GET /analytics/overview | 387 | 776 | 906 |
| GET /churn/overview | 37 | 51 | 56 |
| GET /analytics/sessions | 5 | 9 | 11 |
| GET /analytics/capabilities | 2 | 2 | 2 |

All requests returned 200.

## Query plans

PostgreSQL (all statements are SELECT):

| Statement | Plan | Execution | Verdict |
|---|---|---|---|
| customer list page (derived-column CTE with two lateral subscription joins, limit) | index scans on `customers_pkey`, `customer_metrics_customer_id_key`, `subscriptions_customer_id_idx`; quicksort and top-N heapsort | 46 ms | acceptable: status and plan tier are derived at query time from subscriptions, so no index can serve those filters; the cost is one pass over 2,000 customers and grows linearly |
| customer summary (aggregate over the same CTE) | same indexes | 29 ms | acceptable, same reason |
| dashboard overview (status, segments, risk) | same indexes, aggregates | 22 to 28 ms each | acceptable; the CTE is recomputed by each of three statements |
| dashboard revenue by month | sequential scan on `transactions` (3,093 rows removed by filter, 12,167 kept) | 11 ms | acceptable at this size; the date filter keeps 80 percent of the table, so an index would not help |
| churn overview and top list | nested loop over the same indexes | under 1 ms | good |
| predict_churn feature facts | index scans on `customers_pkey`, `subscriptions_customer_id_idx`, `transactions_customer_id_idx` | under 0.1 ms each | good |
| `churn_predictions` (50 rows) and `dataset_metadata` (1 row) | sequential scan | under 0.1 ms | fine, tables are tiny |

MongoDB `activity_events` (indexes: `_id_`, `customer_id_1_timestamp_-1`, `event_id_1`, `event_type_1_timestamp_-1`):

| Query | Plan | Examined | Verdict |
|---|---|---|---|
| account activity (one customer) | IXSCAN on `customer_id_1_timestamp_-1`, FETCH, in-memory SORT (tie-break on `event_id`) | 24 keys, 24 documents, 0 ms | good; the sort stage only orders the matched account's events |
| account activity with event types | same | 92 keys, 92 documents, 1 ms | good |
| dashboard daily activity aggregation (timestamp range only) | **COLLSCAN**, then GROUP | 395,311 documents, 0 keys, 226 ms in the database | **bottleneck** |

## Finding: the dashboard overview is slow because of one MongoDB scan

`GET /analytics/overview` has a p50 of 387 ms and a p95 of 776 ms, the slowest read endpoint (the next slowest, the 100-row customer page, has a p50 of 112 ms). The four PostgreSQL statements take about 89 ms. `activity.daily_counts` takes about 281 ms because no index starts with `timestamp`, so the 30-day range filter reads every document. Timing the Python route directly (p50 376 ms) against the Host (p50 379 ms) shows the Host adds no measurable time.

Trial of the candidate index `{timestamp: -1}` on the test database (36,966 documents, 30-day window, 7 runs each; the index was dropped again and the index list restored):

| | plan | documents examined | keys examined | p50 |
|---|---|---|---|---|
| before | GROUP > COLLSCAN | 36,966 | 0 | 26.5 ms |
| with index | GROUP > FETCH > IXSCAN | 4,016 | 4,016 | 11.7 ms |

That is a 2.3 times speed-up on a database a tenth of the dev size, with 89 percent fewer documents read. The scan cost grows with the collection while the indexed cost grows with the window, so the gap should be larger on the 395k-document dev collection. That larger gain is an expectation, not a measurement: the index was not created on the development database.

**Decision: recommended, not applied.** The change belongs in `server/scripts/mongo_setup.py` (and the provisioning tests that list indexes), needs the owner login on every environment, and is an additive schema change. It is outside the scope of an evaluation task and is listed for Phase 8 or a follow-up.

## Other observations

- `get_customer_metrics` costs 70 ms with no filter and 5 to 10 ms with filters, because the filters shrink the working set before sorting. Linear in customers; not a concern at 2,000.
- The overview recomputes the customer CTE three times. One shared pass would save about 40 ms. Not worth a change at this size.
- An earlier run showed a 394 ms outlier for `get_customer_metrics limit 50` (p95 261 ms) that did not repeat in the final run (max 81 ms). Treated as measurement noise.
- Hosted-model questions take 3.8 s on average (P7-06), so the database tier is under 3 percent of end-to-end time for tool-based answers.

## Not run

Concurrent load, the Python 3.11 conformance environment, browser rendering time, and index creation on the development databases.
