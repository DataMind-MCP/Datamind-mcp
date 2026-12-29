# DataMind MCP dataset specification

## 1. Purpose and status

This document specifies the deterministic synthetic dataset: generator parameters, random source, distributions, the subscription lifecycle and churn hazard, the churn label, leakage controls, file formats, checksum and the load and rebuild order. It implements Requirement 4 of the spec `.kiro/specs/phase3-business-data` (task P3-02). Table and column definitions are in `docs/data/data-dictionary.md`.

Status: documentation only. It follows decisions D5 to D8 of `CONTRACT_DECISIONS.md`, approved by the Project Owner on 2026-12-23, when MCP contract v1.1.0 was frozen. No generator has been run for this document, so it contains no realised figure (section 12).

> **Synthetic data.** All data described here is synthetic. It contains no real personal data. Every email uses `example.com`, `example.org` or `example.net`. Metrics computed on this data do not estimate real-world performance.

Sources are cited inline: `(D8)` is decision D8 of `CONTRACT_DECISIONS.md`, `(Req 4.10)` is acceptance criterion 10 of Requirement 4, `(design 7.4)` is section 7.4 of `design.md`. Distributions, rates and constants copied from the design are **design targets, not results**.

## 2. Generator parameters

Command, run from `server/` (design 7):

```text
python -m scripts.generate_dataset --seed N [--as-of YYYY-MM-DD] [--customers N] [--output-dir PATH]
```

| Parameter | Type | Default | Allowed range | Invalid input |
|---|---|---|---|---|
| `seed` | integer | required | 0 to 4,294,967,295 | exit non-zero (2), message names `seed`, no file written or modified |
| `as_of_date` (`--as-of`) | date `YYYY-MM-DD` | current UTC date, recorded in the manifest | a valid calendar date | same, names `as_of_date` |
| customer count (`--customers`) | integer | 2,000 | 1 to 100,000 | same, names `customer_count` |

Validation runs before any file is opened (design 7.1).

Constant, not a parameter:

| Constant | Value | Rule |
|---|---|---|
| `HISTORY_MONTHS` | 24 | The history window: 24 calendar months before the As_Of_Date up to and including it. It is a versioned module constant (`app/domain/constants.py`). It is not a command-line flag, environment variable, function argument, setting or database column. It is bound into `generator_version` and recorded in the manifest as `history_months`. Changing it requires a new `generator_version` and a new entry in this document. |

Other rules:

- 100,000 customers is the approved initial maximum. It is a generator safeguard, not a wire-schema change. Ids widen naturally beyond four digits (`CUST-9999`, `CUST-10000`). No 9,999 limit exists (Req 4.9).
- The default `as_of_date` depends on the wall clock only through the value written to the manifest. A later run with the explicit value reproduces the bytes.
- Output directory: the `--output-dir` argument, else the environment variable `DATAMIND_DATASET_DIR`, else `server/data/generated/`. The default directory must be git-ignored before the first generation (Req 7.20). The generator refuses an output path equal to a filesystem root or to the repository root.
- On success the command prints row counts per table, event counts for the nine event types, the realised churn rate and the Dataset_Checksum, then exits 0. It prints no latent value, name, email or temporary path (design 7.8).

## 3. Determinism

The same resolved parameters (`seed`, `as_of_date`, customer count) and the same `generator_version` give byte-identical Dataset_Files, manifest included, and an identical Dataset_Checksum. The result does not depend on the wall-clock time of the run (Req 7.2).

### 3.1 Random source (design 7.2)

- One `random.Random` (Mersenne Twister) per stream. Only `random()` and `getrandbits(k)` are called. Nothing else from the `random` module is used (no `choice`, `shuffle`, `randint`, `gauss`), because their algorithms changed between Python releases.
- Own helpers: `u()`, `below(n)`, `between(lo, hi)`, `chance(p)`, `pick(items)`, `weighted(pairs)` (integer weights), `shuffle(items)` (Fisher-Yates from the end) and `binomial(trials, p)`.
- `below(n)`: `n == 1` returns 0 without a draw. Otherwise `k = n.bit_length()` and `getrandbits(k)` is redrawn until the value is below `n`.
- Per-customer substreams from SHA-256. Customer `i` (1-based) has four independent streams: `attr`, `life`, `txn`, `evt`:

```python
def substream(seed: int, purpose: str, index: int) -> Rng:
    digest = hashlib.sha256(f"datamind-gen|{seed}|{purpose}|{index}".encode("ascii")).digest()
    return Rng(int.from_bytes(digest[:16], "big"))
```

- Floating-point policy: only `+ - * /`, comparisons, `min`, `max` and `int()` on bounded values. No `math.exp`, `log`, `pow`, `sin` and no `**` with a non-integer exponent (no libm functions). Money is `Decimal`. Floats exist only for probabilities, the Latent_Risk and the activity level. Dates use `datetime.date` arithmetic. Time of day is integer milliseconds. No builtin `hash()`, no iteration over sets.
- The generator, `scripts/gen/**` and `app/domain/**` import only the Python standard library, so a stand-alone interpreter can run them without the server virtual environment (Req 7.23).

### 3.2 `generator_version` (design 7.2)

```python
RNG_ID = "mt19937-gb-sha256sub-v1"
HISTORY_MONTHS = 24
GENERATOR_VERSION = f"datamind-gen-1.0.0+hist{HISTORY_MONTHS}+rng-{RNG_ID}"
# = "datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1"
```

- `RNG_ID` changes whenever a helper algorithm or the random source changes.
- `GENERATOR_VERSION` changes whenever any distribution, table, probability, step or `HISTORY_MONTHS` changes. Probabilities are literals in code, so a change to one is a version change.
- Both are recorded in the manifest. `verify_dataset` refuses to compare datasets of different generator versions.

| Version | Content |
|---|---|
| `datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1` | initial design (this document) |

### 3.3 Cross-interpreter verification plan (Req 7.23)

- A test generates at least two parameter sets (one with an As_Of_Date at a month end, one at a leap day) in separate processes on at least two locally installed Python minor versions. It asserts that every file SHA-256, the manifest bytes and the Dataset_Checksum are equal.
- Interpreters in scope: the 3.12 virtual environment and Python 3.14, both locally installed.
- **Python 3.11 is not installed. Its verification is pending.** This document makes no claim of 3.11 compatibility. Installing 3.11 side by side needs the Project Owner's explicit authorisation. Python 3.15 is a pre-release and is informational only (design 20).
- The Progress_Log records the interpreter versions that were verified, or the explicit pending verification (Req 20.9).
- **Result (P3-05, 2026-12-24):** `tests/test_gen_cross_interpreter.py` with `DATAMIND_CROSS_PYTHONS` set to the server venv (Python 3.12.10) and Python 3.14.10: 3 passed (seed 42 as-of 2026-12-31 with 60 customers; seed 4294967295 as-of 2028-02-29 with 60; seed 0 as-of 2026-12-23 with 200). Every file digest, the manifest and the checksum were equal. Information only: the same three sets on Python 3.15.2 (pre-release) also passed. Python 3.11 compatibility is not verified; CI after Phase 6 is the first 3.11 evidence.

## 4. Customer attributes and distributions

Design targets, not results (design 7.3). Integer weights are drawn with `weighted`.

| Attribute | Distribution |
|---|---|
| `segment` | starter 55, growth 33, enterprise 12 |
| `industry` | fintech 16, healthcare 12, retail 18, manufacturing 12, logistics 10, education 10, saas 22 |
| `region` | north_america 42, europe 30, apac 20, middle_east 8 |
| `seats` | starter 1 to 10, growth 10 to 60, enterprise 50 to 500, uniform integer |
| company `name` | `"<prefix> <suffix>"` from 40 prefixes and 30 suffixes (`lists.py`), ASCII, at most 200 characters |
| `contact_name` | `"<given> <surname>"` from 60 given names and 60 surnames, ASCII, two tokens |
| `email` | `"<given>.<surname>.<index>@<domain>"`, lower case, `index` is the customer index, domain from `example.com`, `example.org`, `example.net` |
| signup date | `W0 + int(max(u1, u2) * span)` days. `W0` is the As_Of_Date minus 24 months (day clamped to the month length). `span` is the day count from `W0` to the As_Of_Date. The maximum of two uniforms favours later signups (growth). |

Latent_Risk `L` (design 7.3). It is never stored and never printed:

```text
L = clamp(((u1 + u2 + u3) / 3) + TIER_SHIFT[segment] + INDUSTRY_SHIFT[industry], 0, 1)
TIER_SHIFT     : starter +0.08, growth 0, enterprise -0.08
INDUSTRY_SHIFT : retail +0.04, education +0.03, logistics +0.02, saas -0.02, healthcare -0.03, others 0
```

`L` is a local variable of the per-customer function. It is passed to the lifecycle and event steps and never into a returned record.

## 5. Subscription lifecycle and the churn hazard

### 5.1 Lifecycle simulation (design 7.4)

State per customer: the current row, `level` (0, 1, 2 with the `Decimal` price factors `Decimal("0.80")`, `Decimal("1.00")`, `Decimal("1.25")`; never floats), `term_months` and `term_start_k`. The billing day is `b = min(signup_day, 28)`. Billing date `D_0` is the signup date. `D_k` (k ≥ 1) is day `b` of the k-th following month.

| Item | Value (design target) |
|---|---|
| Base monthly price (`Decimal`) | starter `49.00`, growth `199.00`, enterprise `799.00` |
| Price | `quantize_money(base * factor[level])` with `Decimal` operands only, `ROUND_HALF_EVEN` |
| Initial `level` | weights 20 (level 0), 60 (level 1), 20 (level 2) |
| Term draw (weights for 1 / 12 / 24 / 36 months) | starter 75/22/2/1, growth 45/45/6/4, enterprise 15/50/20/15 |
| `subscription_type` | follows the term: 1 is `monthly`, 12 is `annual`, 24 or 36 is `multi_year` |

For k = 1, 2, … while `D_k <= As_Of_Date`:

1. `renewal_point = (k - term_start_k) == term_months`.
2. If `renewal_point`, compute `p = cancel_probability(...)` and cancel when `u < p`. On cancel, set `cancelled_at = D_k` and `status = cancelled` and stop. `end_date` stays NULL. The customer has no later row.
3. Otherwise draw one change: upgrade with probability `0.012 * (1.3 - L)` (only if level < 2), else downgrade with probability `0.004 + 0.03 * L` (only if level > 0), else a plain renewal if `renewal_point`, else no change.
4. On a change, set the current row's `end_date = D_k - 1 day` and `status = expired`, and open a new row with `start_date = D_k`, the new level and a new term (kept with probability 70%, redrawn otherwise). Set `term_start_k = k`.
5. Each start (k = 0), change and cancellation emits exactly one `billing_update` event on its date: `subscription_started`, `upgraded`, `downgraded`, `renewed` or `cancelled`.

### 5.2 Hazard inputs

The churn hazard function takes exactly these five enumerated inputs (Req 4.21):

1. Latent_Risk
2. plan tier
3. industry
4. contract renewal timing
5. seeded noise

Contract renewal timing is two values (`term_months` and `renewal_index`), so the five inputs are six function parameters. `renewal_index` is the customer's 1-based count of renewal points reached so far, over all of the customer's subscription rows: the first renewal point (`k - term_start_k == term_months`) has `renewal_index = 1`, the next has 2, and so on. It is computed before the cancel draw at that point. A unit test checks that `inspect.signature(cancel_probability)` has exactly these six parameters:

```python
def cancel_probability(latent: float, plan_tier: str, industry: str,
                       term_months: int, renewal_index: int, noise: float) -> float:
    h = 0.008 + 0.055 * latent + TIER_ADJ[plan_tier] + INDUSTRY_ADJ[industry] + (noise - 0.5) * 0.01
    h = min(0.25, max(0.002, h))
    p = h * min(term_months, 12)
    if renewal_index == 1 and term_months >= 12:
        p = p * 1.5
    return min(0.5, p)
```

```text
TIER_ADJ     : starter +0.010, growth 0, enterprise -0.008
INDUSTRY_ADJ : retail +0.006, education +0.004, logistics +0.003, saas +0.002,
               manufacturing -0.002, healthcare -0.004, fintech 0
```

All values are design targets (design 7.4).

### 5.3 Rules that keep the label honest

- `customers.churned_at` is produced only by the hazard process, in the one place above: `churned_at = cancelled_at` of the last row. No other generator step sets it (Req 4.21, 7.6).
- The Latent_Risk is never written to any Dataset_File, database, log or other file used by training, and is never printed (Req 7.7).
- Observed behaviour depends on `L` and noise only. It does not depend on the future cancellation. There is no pre-churn decay of logins. A customer's activity level in a month never looks at whether a cancellation will follow (design 7.4).
- No single observed feature decides churn (D8).

### 5.4 Targets and deferred validation

Targets, not results (design 7.4): about 3.5% monthly cancellation for monthly terms (about 10% over 90 days), a total churned share of 20 to 35% at the As_Of_Date, and a 90-day label rate among eligible customers of 6 to 12%.

Statistical checks on the generated data (class balance, single-feature predictiveness, leakage tests on features) and any tuning of these targets belong to P5-01. They are outside Phase 3.

## 6. Transactions and events

### 6.1 Transactions (design 7.5)

Design targets, not results.

- One transaction per active billing date `D_k` (including `D_0`), attached to the row active after any change on that date. The cancel date has none.
- `amount = monthly_price`. `transaction_date = D_k` plus a time of day `2h + below(4h)` in milliseconds.
- Status: `failed` with probability `0.01 + 0.07 * L`, else `refunded` with probability 0.006, else `completed`.
- A transaction's `customer_id` equals the `customer_id` of its subscription.

### 6.2 Events (design 7.6)

For each day `d` from the signup date to `min(As_Of_Date, cancelled_at - 1 day)` (to the As_Of_Date when not cancelled):

| Item | Rule (design target) |
|---|---|
| Activity level | `a = clamp(1.25 - 1.1 * L + (u - 0.5) * 0.2, 0.1, 1.3)`, drawn once per customer-month |
| Weekday factor `wf` | 1.0 Monday to Friday, 0.25 weekend |
| Daily count per behaviour type | `binomial(6, min(0.95, m * a * wf / 6))` with daily mean `m` |
| Daily means `m` | login 0.30, page_view 0.55, dashboard_view 0.18, report_export 0.035, feature_usage 0.12, api_call `0.14 * API_MULT[segment]` (starter 0.4, growth 1.0, enterprise 2.0) |
| Time of day | `below(86_400_000)` milliseconds |
| Logout | each login is followed by a logout with probability 0.85, 5 to 240 minutes later, clipped to the end of the same day |
| Support tickets | Bernoulli per day with `p = (0.15 + 2.4 * L * L) / 30` |
| `ticket_category` weights | billing 25, technical 30, account 15, data_quality 12, feature_request 12, outage 6 |
| `priority` weights (low, medium, high) | (60, 30, 10) when L < 0.4, (40, 40, 20) when L < 0.7, otherwise (20, 45, 35) |
| `channel` weights | web 70, mobile 20, api 10 on login, logout, page_view, dashboard_view, report_export and feature_usage. Always `api` on api_call. |
| `feature` | one of 8 names: `report_builder`, `segment_explorer`, `forecasting`, `alerts`, `data_export`, `dashboards`, `api_console`, `scheduling` |
| Free text | none anywhere |

Billing events:

- **Purchase.** Exactly one `billing_update` event with `billing_action = purchase`, the `transaction_id` and an `amount` equal to the transaction amount, for each `completed` transaction. Its timestamp equals the `transaction_date`. No purchase event for `refunded` or `failed` transactions (Req 7.9).
- **Lifecycle.** One `billing_update` event per change date (section 5.1) with a time of day `9h + below(8h)`.

Volume (design target, not a result): about 300 events per customer, so 0.6 to 0.8 million events and roughly 200 MB of JSONL for 2,000 customers. The first run prints the real figure.

### 6.3 Assembly and ids (design 7.7)

Design rules; no figures here are results.

All customers are simulated in index order with no cross-customer state. Ids are assigned in a post-pass in this order: customers, subscriptions (customer index, `start_date`, creation order), transactions (customer index, `transaction_date`), events (timestamp in ms, customer index, creation order). Purchase events carry the final `TXN-` id. Formats and widening rules are in `docs/data/data-dictionary.md` section 3.

`customers.status` is computed by the Status_Rules module over the generated subscriptions, transactions and events at the As_Of_Date. The generator implements these rules nowhere else (Req 7.17).

## 7. Churn label (D8)

| Item | Definition |
|---|---|
| Snapshot_Date `T` | `A − 90 days`, where `A` is the As_Of_Date |
| Horizon `H` | 90 days |
| Eligible customer | signed up at least 30 days before `T` (`created_at <= T − 30 days`) and has a subscription active on `T` under the Active_Predicate |
| `churned_within_90d` | 1 if `churned_at` is in `(T, T + 90 days]`, otherwise 0 |
| Excluded from training | customers churned on or before `T` |

The Active_Predicate is defined in `docs/data/data-dictionary.md` section 7.1. Serving predicts at the As_Of_Date with the same feature builder (D3, D8).

The generator prints the realised churn rate: the share of customers eligible at `T` whose `churned_at` is in `(T, T + 90 days]`, with the eligible count.

## 8. Leakage controls (D8)

The seven controls, numbered as in D8:

1. The feature builder takes an `as_of` argument, and every query filters on timestamps ≤ `as_of`.
2. Excluded from features: `status`, `churned_at`, `rule_churn_risk`, `churn_predictions`, `billing_update` events with `billing_action = cancelled`, and every row dated after `T`.
3. A test changes and deletes rows dated after `T` and asserts that the features are unchanged.
4. The split is by customer, stratified, with a fixed seed. Preprocessing is fitted on the training split only. Any target encoding is fitted per fold.
5. Thresholds and the model are chosen on validation data. The test split is used once, for the reported results.
6. The latent generator variable is never written to a database or file used by training.
7. Every report states that the data is synthetic and that the metrics do not estimate real-world performance.

Which phase enforces which control:

| Control | Phase 3 | Phase 5 |
|---|---|---|
| 6 | Enforced structurally. The Latent_Risk is a local variable and is never written, printed or logged (Req 7.7). | |
| 1, 3 | Preconditions only. Every event, transaction and subscription row carries a date or timestamp, and nothing is dated after `A`. | The feature builder and its tests (P5-02 and P5-08; see the note below) |
| 2 | The excluded sources exist as separate columns and tables, so they can be excluded by name. | The feature builder excludes them |
| 4, 5 | | Training and evaluation |
| 7 | This document states it (section 1). | Every training and evaluation report states it |

Statistical checks (class balance, single-feature predictiveness, feature leakage tests) belong to P5-01.

Clarification (Phase 5, OD-P5-7, approved by the Project Owner): this table used to name P5-01 for "the feature builder and its tests", while `TASK_BREAKDOWN.md` makes the shared feature builder P5-02. As implemented, P5-01 owns the snapshot, label and eligibility validation, the EDA and leakage analysis and the candidate feature documentation; P5-02 owns the shared feature builder, preprocessing and missing values; P5-08 owns the serving extraction and the post-`T` mutation test (control 3). Results: `docs/ml/eda_leakage.md` (1,198 eligible customers, 94 positive, 7.85%, inside the 6 to 12% target of section 5.4) and `docs/ml/README.md`.

## 9. Dataset_Files and manifest

Exactly five files in the Output_Directory: `customers.csv`, `subscriptions.csv`, `transactions.csv`, `activity_events.jsonl` and `manifest.json`. Column order, formatting and row order of the four data files are in `docs/data/data-dictionary.md` section 14.

`manifest.json` (design 8.4) uses `sort_keys=True`, `indent=2`, `ensure_ascii=True`, LF line endings and a final newline. It holds no timestamp. The numbers below are illustrative placeholders, not results.

```json
{
  "as_of_date": "2026-12-23",
  "customer_count": 2000,
  "dataset_checksum": "<64 hex>",
  "dataset_version": "ds-<first 12 hex of dataset_checksum>",
  "event_counts": {"api_call": 0, "billing_update": 0, "dashboard_view": 0, "feature_usage": 0,
                   "login": 0, "logout": 0, "page_view": 0, "report_export": 0, "support_ticket": 0},
  "generator_version": "datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1",
  "history_months": 24,
  "row_counts": {"activity_events": 0, "customers": 0, "subscriptions": 0, "transactions": 0},
  "seed": 42,
  "sha256": {"activity_events.jsonl": "<hex>", "customers.csv": "<hex>",
             "subscriptions.csv": "<hex>", "transactions.csv": "<hex>"},
  "snapshot_date": "2026-09-24"
}
```

| Field | Type and rule |
|---|---|
| `as_of_date` | `YYYY-MM-DD` |
| `snapshot_date` | `as_of_date − 90 days` |
| `customer_count` | integer, 1 to 100,000 |
| `seed` | integer, 0 to 4,294,967,295 |
| `generator_version` | string (section 3.2), includes the RNG identifier and `HISTORY_MONTHS` |
| `history_months` | integer, 24 |
| `row_counts` | integer per data file |
| `event_counts` | integer for each of the nine event types, 0 when none exist |
| `sha256` | 64 lowercase hex characters per data file |
| `dataset_checksum` | 64 lowercase hex characters (section 10) |
| `dataset_version` | `"ds-"` plus the first 12 hex characters of `dataset_checksum` |

`generated_at` is not in the manifest or any file. The PG_Loader records it in `dataset_metadata` at load time with the load transaction's `now()` (Req 8.4).

## 10. Dataset_Checksum

Per-file digest: SHA-256 over the file bytes, read in 1 MiB chunks, as 64 lowercase hex characters.

Checksum text: one line `<sha256>  <filename>\n` (two spaces, LF) per file, in the fixed order below. The checksum is the SHA-256 of that text encoded as UTF-8.

| Part | Lines, in order |
|---|---|
| Business part | `customers.csv`, `subscriptions.csv`, `transactions.csv` |
| Activity part | `activity_events.jsonl` |
| Dataset_Checksum | all four, in the order `customers.csv`, `subscriptions.csv`, `transactions.csv`, `activity_events.jsonl` |

```python
FILES = ("customers.csv", "subscriptions.csv", "transactions.csv", "activity_events.jsonl")
def part_checksum(sha_by_file, names) -> str:
    text = "".join(f"{sha_by_file[n]}  {n}\n" for n in names)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
business_checksum = part_checksum(sha, FILES[:3])
activity_checksum = part_checksum(sha, FILES[3:])
dataset_checksum  = part_checksum(sha, FILES)
```

The manifest, `generated_at` and any time of generation or load are excluded. The checksum is computed from text built from `Decimal` only, so it does not depend on floating-point behaviour or on the Python version.

Atomic write (design 8.6): the generator writes the four data files and the manifest into a sibling temporary directory `<output>.tmp-<pid>`, flushes and `fsync`s each file, then swaps the directory into place (rename the old directory to `<output>.old-<pid>`, `os.replace` the new one, delete the old one). A failed or interrupted run leaves no partial or mixed set and leaves the previous output untouched. On Windows the rename is retried 5 times with 200 ms sleeps.

## 11. Loading and rebuild lifecycle

Order of the Reset_Command (design 10.2, Req 12). The principle is to generate and validate first and destroy last.

1. **Pre-flight, read-only, before any generation** (Req 12.16): validate the parameters. Check that the confirmed database names equal `current_database()` and the MongoDB database name, that they are in the allowlist (`datamind_business`, `datamind_activity` or a test target), and that the business database holds no Host table (`users`, `_prisma_migrations`). The checks are repeated on the destructive connection immediately before the truncation. A refusal changes nothing.
2. **Generate into a staging directory** (`server/data/reset-staging-<pid>/`). The Output_Directory is untouched.
3. **Validate the staged dataset:** re-hash every file against `manifest.sha256`, recompute `dataset_checksum`, check the manifest against the parameters (`seed`, `as_of_date`, `customer_count`, `history_months`, `generator_version`), check line counts, check every id format and the gap-free numeric sequence.
4. **Privileged reset** (only after steps 1 to 3 pass): truncate the six business tables in one transaction as the Owner_Role (`migration_history` is not listed), then delete the events of `activity_events` and verify it is empty. The collection, validator and indexes stay.
5. **Load** the business rows (PG_Loader, one transaction), then the events (Event_Loader).
6. **Materialise** `customer_metrics` and `customers.status` (Metrics_Materializer).
7. **Consistency check** across both stores.
8. **Promote** the staging directory into the Output_Directory. `verify_dataset` can then confirm that both stores hold the Dataset_Files bytes.

Rules:

- A generation or validation failure never empties a store. Nothing is deleted before step 4.
- The loaders refuse a non-empty store and have no overwrite, force, truncate or replace flag or parameter.
- The reset is not atomic across PostgreSQL and MongoDB. After a failure from step 4 on, each store is in a named state (`unchanged`, `empty`, `loaded`, `materialised`), and the command prints which. Re-running the reset with the same parameters gives the same outcome.
- Partial-failure recovery is documented in `docs/data/reset-runbook.md`, to be written in P3-07.
- `--seed` and `--as-of` are required for the reset, so that it can be repeated exactly.
- **No development database is reset by this step (P3-02).** This task writes documentation only.

## 12. Realised figures

Copied from the output of one run, nothing added (P3-05, 2026-12-24).

- Command, from `server/`: `.venv\Scripts\python.exe -m scripts.generate_dataset --seed 20261223 --as-of 2026-12-23 --customers 2000 --output-dir data\generated`
- Interpreter: Python 3.12.10 (server virtual environment). Exit 0, 39.1 s wall time on the development laptop.
- `generator_version`: `datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1`
- `dataset_version`: `ds-6f4f387c9517`
- `dataset_checksum`: `6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`

| Table or file | Rows |
|---|---:|
| `customers` | 2,000 |
| `subscriptions` | 6,870 |
| `transactions` | 15,260 |
| `activity_events` | 395,311 |

| Event type | Count |
|---|---:|
| `api_call` | 27,772 |
| `billing_update` | 21,665 |
| `dashboard_view` | 41,943 |
| `feature_usage` | 27,924 |
| `login` | 69,133 |
| `logout` | 58,801 |
| `page_view` | 126,837 |
| `report_export` | 8,069 |
| `support_ticket` | 13,167 |

- Churn label rate at `T = 2026-09-24`: 94 of 1,198 eligible customers (7.85%). This is inside the 6 to 12% design target.
- Customers churned by the As_Of_Date: 329 of 2,000 (16.45%). This is **below** the 20 to 35% design target of section 5.4. No value was tuned: statistical tuning belongs to P5-01, and changing a probability changes `GENERATOR_VERSION`.
- Events per customer: 197.7 on average (design target about 300). File size of `activity_events.jsonl`: 60,395,871 bytes (design estimate about 200 MB).

These files are git-ignored (`server/data/`) and are not committed.

Reset check (P3 final gate, 2026-12-24): two Reset_Command runs with the same parameters (`--seed 20261223 --as-of 2026-12-23 --customers 2000`) on the Test_Targets (`datamind_business_test`, `datamind_activity_test`) each printed `rows customers: 2000`, `rows subscriptions: 6870`, `rows transactions: 15260`, `rows customer_metrics: 2000`, `rows churn_predictions: 0`, `rows dataset_metadata: 1`, `events activity_events: 395311` and `dataset_checksum: 6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`, the same checksum as the standalone generator run above. `check_consistency` reported 0 for all seven checks and `verify_dataset` passed every comparison. The development stores were loaded afterwards (section 12.2).

### 12.1 Implementation choices where the design was silent

Recorded so that the bytes can be reproduced from the text. Each is part of `generator_version` `datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1`.

- Draw order of the `attr` stream: segment, industry, region, seats, company prefix, company suffix, given name, surname, email domain, two uniforms for the signup date, three uniforms for the Latent_Risk.
- `life` stream: initial level, initial term; then per billing date: at a renewal point the noise and the cancel uniform, then the upgrade draw (only when level < 2), the downgrade draw (only when level > 0), and on a change the keep-term draw and, when redrawn, the term. The time of day of each lifecycle `billing_update` event (`9h + below(8h)`) is drawn from the `life` stream when the change happens.
- `txn` stream: per billing date, the time of day, then the `failed` draw and, if not failed, the `refunded` draw.
- `evt` stream: the activity level is drawn on the first simulated day of each calendar month. Per day the behaviour types are drawn in the order login, page_view, dashboard_view, report_export, feature_usage, api_call; per event the time of day, then the metadata (`feature` before `channel`), then for a login the logout draw and its delay. The logout carries the channel of its login. The support-ticket draw comes last each day (category, then priority).
- Event creation order inside a customer (the tie-breaker for equal timestamps): lifecycle events, then purchase events, then behavioural events.

### 12.2 Development stores (task 10.7, 2026-12-24)

One controlled reset of the development stores, authorised by the Project Owner, run once. Commands from `server/` with the server venv (Python 3.12.10):

1. Read-only pre-flight as `datamind_analytics_ro` (session read-only `on`): the six business tables of `datamind_business` held 0 rows, no Host table was present, and `datamind_activity.activity_events` held 0 documents with the strict validator and the four indexes in place. `datamind_host` fingerprint `7b0bf736da78c24c3658cf864cc03e49707108a45111590bb65acaf248f91441`.
2. `.venv\Scripts\python.exe -m scripts.reset_dataset --profile dev --confirm-business-db datamind_business --confirm-activity-db datamind_activity --seed 20261223 --as-of 2026-12-23 --customers 2000`: exit 0, 72.6 s. Printed `rows customers: 2000`, `rows subscriptions: 6870`, `rows transactions: 15260`, `rows customer_metrics: 2000`, `rows churn_predictions: 0`, `rows dataset_metadata: 1`, `events activity_events: 395311`, `dataset_checksum: 6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`. Dataset_Version `ds-6f4f387c9517`, equal to the generator run above.
3. `.venv\Scripts\python.exe -m scripts.verify_dataset --profile dev`: exit 0, 50.5 s, 5 PASS (export checksum equals `dataset_metadata`; each of the four exported files equals the regenerated file).
4. `.venv\Scripts\python.exe -m scripts.check_consistency --profile dev`: exit 0, 1.8 s, all seven checks 0.
5. `DATAMIND_DEV_SMOKE=1` with `.venv\Scripts\python.exe -m pytest tests/test_dev_smoke.py -v`: 4 passed in 0.91 s (runtime read-only logins only; see task 12.7).
6. `GET /health/ready` on the running server: HTTP 200, `ready`, PostgreSQL and MongoDB `up`.
7. From the repository root, `scripts\dev-db\status.ps1 -Verify`: 31 passed, 0 failed.
8. `datamind_host` after the run: 5 tables, row counts unchanged (`_prisma_migrations` 2, all other tables 0), fingerprint unchanged.

## 13. Open points

1. **Python 3.11** is not installed. Its verification is pending (section 3.3).
2. **Development stores**: resolved on 2026-12-24. Loaded by one authorised Reset_Command run (section 12.2).
3. **Total churned share** at the As_Of_Date is 16.45%, below the 20 to 35% design target (section 12). Tuning belongs to P5-01.

Resolved during the P3-02 review (recorded in `PROGRESS_LOG.md`):

- `renewal_index` is defined in section 5 (clarification of design 7.4; no approved value changes).
- Default `as_of_date`: the current UTC date when the generator runs. In the reset flow the generator and the loaders run in one command on the same UTC date, so this equals the load date of D8. A standalone generation records the date it used in the manifest.
- History window: D8 names a 24-month window; the Project Owner fixed it as the versioned constant `HISTORY_MONTHS = 24` (2026-12-23). The value is unchanged.
- Reset guards: the confirmation, allowlist, `current_database()` and Host-table checks run read-only before generation and again before the truncation (Req 12.16). Generation and validation still finish before anything destructive runs, as the Project Owner decided.
