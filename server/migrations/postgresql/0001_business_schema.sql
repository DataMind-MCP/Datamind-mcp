-- 0001_business_schema.sql: the six business tables of D7 (P3-03).
--
-- Applied by the Migration_Runner (python -m scripts.migrate) as the database's
-- Owner_Role, in one transaction together with its migration_history row.
-- Definitions follow docs/data/data-dictionary.md section 4 exactly.
-- Forward-only: an applied file is never edited (the runner enforces its
-- SHA-256). Privileges come from 0002 (P3-04); role-level settings come from
-- provisioning. This file holds no grants and no role names. LF line endings.

CREATE TABLE customers (
    id            text    PRIMARY KEY,
    name          text    NOT NULL,
    contact_name  text    NOT NULL,
    email         text    NOT NULL,
    segment       text    NOT NULL,
    industry      text    NOT NULL,
    region        text    NOT NULL,
    seats         integer NOT NULL,
    status        text    NOT NULL,
    created_at    date    NOT NULL,
    churned_at    date,
    CONSTRAINT customers_id_format CHECK (
        id ~ '^CUST-[0-9]{4,}$' AND id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT customers_name_ck CHECK (
        name ~ '[^[:space:]]' AND char_length(name) <= 200 AND name !~ '[[:cntrl:]]'),
    CONSTRAINT customers_contact_name_ck CHECK (
        contact_name ~ '[^[:space:]]' AND char_length(contact_name) <= 200
        AND contact_name !~ '[[:cntrl:]]'),
    CONSTRAINT customers_email_ck CHECK (
        char_length(email) <= 254
        AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
    CONSTRAINT customers_segment_ck  CHECK (segment  IN ('starter','growth','enterprise')),
    CONSTRAINT customers_industry_ck CHECK (industry IN
        ('fintech','healthcare','retail','manufacturing','logistics','education','saas')),
    CONSTRAINT customers_region_ck   CHECK (region   IN
        ('north_america','europe','apac','middle_east')),
    CONSTRAINT customers_status_ck   CHECK (status   IN ('active','at_risk','churned')),
    CONSTRAINT customers_seats_ck    CHECK (seats >= 0),
    CONSTRAINT customers_churn_after_signup_ck CHECK (churned_at IS NULL OR churned_at >= created_at)
);
CREATE INDEX customers_segment_idx    ON customers (segment);
CREATE INDEX customers_industry_idx   ON customers (industry);
CREATE INDEX customers_region_idx     ON customers (region);
CREATE INDEX customers_status_idx     ON customers (status);
CREATE INDEX customers_created_at_idx ON customers (created_at);

CREATE TABLE subscriptions (
    id                text          PRIMARY KEY,
    customer_id       text          NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    subscription_type text          NOT NULL,
    term_months       smallint      NOT NULL,
    monthly_price     numeric(12,2) NOT NULL,
    start_date        date          NOT NULL,
    end_date          date,
    status            text          NOT NULL,
    cancelled_at      date,
    CONSTRAINT subscriptions_id_format CHECK (id ~ '^SUB-[0-9]{6,}$'),
    CONSTRAINT subscriptions_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT subscriptions_type_ck   CHECK (subscription_type IN ('monthly','annual','multi_year')),
    CONSTRAINT subscriptions_term_ck   CHECK (term_months IN (1,12,24,36)),
    CONSTRAINT subscriptions_type_term_ck CHECK (
        (subscription_type = 'monthly'    AND term_months = 1)
     OR (subscription_type = 'annual'     AND term_months = 12)
     OR (subscription_type = 'multi_year' AND term_months IN (24,36))),
    CONSTRAINT subscriptions_price_ck  CHECK (monthly_price >= 0 AND monthly_price <= 1000000),
    CONSTRAINT subscriptions_status_ck CHECK (status IN ('active','cancelled','expired')),
    CONSTRAINT subscriptions_end_after_start_ck CHECK (end_date IS NULL OR end_date >= start_date),
    CONSTRAINT subscriptions_cancel_after_start_ck CHECK (cancelled_at IS NULL OR cancelled_at >= start_date),
    CONSTRAINT subscriptions_cancelled_status_ck CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
);
CREATE INDEX subscriptions_customer_id_idx ON subscriptions (customer_id);

CREATE TABLE transactions (
    id                 text           PRIMARY KEY,
    customer_id        text           NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    subscription_id    text           NOT NULL REFERENCES subscriptions (id) ON DELETE RESTRICT,
    amount             numeric(12,2)  NOT NULL,
    transaction_date   timestamptz(3) NOT NULL,
    transaction_status text           NOT NULL,
    CONSTRAINT transactions_id_format CHECK (id ~ '^TXN-[0-9]{6,}$'),
    CONSTRAINT transactions_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT transactions_subscription_id_format CHECK (subscription_id ~ '^SUB-[0-9]{6,}$'),
    CONSTRAINT transactions_amount_ck CHECK (amount >= 0 AND amount <= 1000000),
    CONSTRAINT transactions_status_ck CHECK (transaction_status IN ('completed','refunded','failed'))
);
CREATE INDEX transactions_customer_id_idx     ON transactions (customer_id);
CREATE INDEX transactions_subscription_id_idx ON transactions (subscription_id);

CREATE TABLE customer_metrics (
    id                 bigint        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id        text          NOT NULL UNIQUE REFERENCES customers (id) ON DELETE RESTRICT,
    as_of_date         date          NOT NULL,
    purchase_count     integer       NOT NULL,
    total_spending     numeric(14,2) NOT NULL,
    last_activity_date date,
    last_login_date    date,
    login_frequency    numeric(8,2)  NOT NULL,
    support_requests   integer       NOT NULL,
    usage_score        numeric(5,2)  NOT NULL,
    rule_churn_risk    text          NOT NULL,
    CONSTRAINT customer_metrics_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT customer_metrics_counts_ck CHECK (
        purchase_count >= 0 AND support_requests >= 0
        AND total_spending >= 0 AND login_frequency >= 0),
    CONSTRAINT customer_metrics_usage_ck CHECK (usage_score >= 0 AND usage_score <= 100),
    CONSTRAINT customer_metrics_risk_ck  CHECK (rule_churn_risk IN ('low','medium','high'))
);

CREATE TABLE churn_predictions (
    customer_id       text         NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    model_version     text         NOT NULL,
    churn_probability numeric(5,4) NOT NULL,
    churn_risk        text         NOT NULL,
    will_churn        boolean      NOT NULL,
    scored_at         timestamptz  NOT NULL,
    PRIMARY KEY (customer_id, model_version),
    CONSTRAINT churn_predictions_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT churn_predictions_model_version_ck CHECK (
        model_version ~ '[^[:space:]]' AND char_length(model_version) <= 64),
    CONSTRAINT churn_predictions_probability_ck CHECK (churn_probability >= 0 AND churn_probability <= 1),
    CONSTRAINT churn_predictions_risk_ck CHECK (churn_risk IN ('low','medium','high'))
);

CREATE TABLE dataset_metadata (
    id                 smallint    PRIMARY KEY DEFAULT 1,
    dataset_version    text        NOT NULL,
    generator_version  text        NOT NULL,
    seed               bigint      NOT NULL,
    as_of_date         date        NOT NULL,
    snapshot_date      date        NOT NULL,
    generated_at       timestamptz NOT NULL,
    customer_count     integer     NOT NULL,
    subscription_count integer     NOT NULL,
    transaction_count  integer     NOT NULL,
    dataset_checksum   text        NOT NULL,
    CONSTRAINT dataset_metadata_single_row_ck CHECK (id = 1),
    CONSTRAINT dataset_metadata_version_ck   CHECK (dataset_version ~ '^ds-[0-9a-f]{12}$'),
    CONSTRAINT dataset_metadata_generator_ck CHECK (generator_version ~ '[^[:space:]]'),
    CONSTRAINT dataset_metadata_seed_ck      CHECK (seed BETWEEN 0 AND 4294967295),
    CONSTRAINT dataset_metadata_snapshot_ck  CHECK (snapshot_date = as_of_date - 90),
    CONSTRAINT dataset_metadata_counts_ck    CHECK (
        customer_count >= 0 AND subscription_count >= 0 AND transaction_count >= 0),
    CONSTRAINT dataset_metadata_checksum_ck  CHECK (dataset_checksum ~ '^[0-9a-f]{64}$')
);
