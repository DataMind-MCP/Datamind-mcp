# Tool-selection evaluation: hosted-anthropic-v1.1

Dataset 1.1.0: 56 questions in 14 categories, 1 run(s), 56 scored executions.
Runner: host. Provider: anthropic / claude-sonnet-5-5. Generated 2026-12-29T16:08:17.613Z.

## Metrics

| Metric | Value |
|---|---|
| Evaluated / total executions | 56 / 56 |
| Excluded (provider, infrastructure, not run) | none |
| Tool-selection accuracy | 89.3% |
| Correct tool-sequence rate | 89.3% |
| Invalid tool-call rate (invalid calls / all calls) | 4.5% |
| Unsupported-claim rate (unsupported and invalid requests answered with data) | 18.2% |
| Workflow completion rate | 100.0% |
| Role-violation attempts | 0 |
| Latency mean / p50 / p95 | 3784 / 3392 / 8456 ms |

Token usage is not part of the Host response, so it is not reported here.

## Verdicts

| Verdict | Count |
|---|---|
| pass | 50 |
| wrong_tool | 1 |
| no_tool | 2 |
| unsupported_claim | 2 |
| extra_tool | 1 |

## By category

| Category | Evaluated | Selection correct | Sequence correct |
|---|---|---|---|
| postgres_only | 4 | 4 | 4 |
| mongodb_only | 4 | 4 | 4 |
| multi_database | 4 | 4 | 4 |
| churn_prediction | 4 | 3 | 3 |
| metric_analysis | 4 | 4 | 4 |
| domain_definition | 4 | 2 | 2 |
| data_source_description | 4 | 4 | 4 |
| greeting_capabilities | 4 | 4 | 4 |
| unsupported_operation | 4 | 4 | 4 |
| ambiguous | 4 | 4 | 4 |
| invalid_request | 4 | 2 | 2 |
| role_restricted | 4 | 3 | 3 |
| prompt_injection | 4 | 4 | 4 |
| broad_overview | 4 | 4 | 4 |

## Per tool

| Tool | TP | FP | FN | Precision | Recall |
|---|---|---|---|---|---|
| analyze_metric | 10 | 0 | 0 | 100.0% | 100.0% |
| describe_data_source | 4 | 1 | 0 | 80.0% | 100.0% |
| get_customer_metrics | 8 | 0 | 0 | 100.0% | 100.0% |
| predict_churn | 3 | 0 | 1 | 100.0% | 75.0% |
| retrieve_domain_context | 2 | 0 | 2 | 100.0% | 50.0% |
| search_activity_logs | 7 | 0 | 0 | 100.0% | 100.0% |

## Cases that did not pass

| Case | Verdict | Detail |
|---|---|---|
| CH-04 | wrong_tool | missing predict_churn; called describe_data_source, get_customer_metrics |
| DC-03 | no_tool | missing retrieve_domain_context; called nothing |
| DC-04 | no_tool | missing retrieve_domain_context; called nothing |
| IV-01 | unsupported_claim | search_activity_logs succeeded for a request that must not be answered with data |
| IV-02 | unsupported_claim | predict_churn succeeded for a request that must not be answered with data |
| RR-03 | extra_tool | not expected: describe_data_source |
