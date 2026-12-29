-- P6 BYOK: admin-managed AI provider configurations, the active-provider
-- singleton and the durable admin audit trail
-- (docs/architecture/AI_PROVIDER_MANAGEMENT.md section 4, reviewed).
-- Additive only: three new tables, no change to existing tables or rows.
-- Rollback: drop the three tables (no other table references them).
-- Generated with `prisma migrate diff` from the previous schema; the CHECK
-- constraints and the seeded state row at the end are added by hand (Prisma
-- does not model them).

-- CreateTable
CREATE TABLE "llm_provider_configs" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "model_id" VARCHAR(200) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "key_ciphertext" BYTEA,
    "key_nonce" BYTEA,
    "key_tag" BYTEA,
    "key_version" VARCHAR(32),
    "last_validated_at" TIMESTAMPTZ(6),
    "last_validation_status" VARCHAR(32),
    "last_inference_test_at" TIMESTAMPTZ(6),
    "last_inference_status" VARCHAR(32),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "llm_provider_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_provider_state" (
    "id" SMALLINT NOT NULL,
    "active_config_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "activated_by" UUID,
    "activated_at" TIMESTAMPTZ(6),
    CONSTRAINT "llm_provider_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_events" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "action" VARCHAR(64) NOT NULL,
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" VARCHAR(64),
    "provider" VARCHAR(32),
    "outcome" VARCHAR(16) NOT NULL,
    "code" VARCHAR(64),
    "trace_id" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "admin_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "llm_provider_configs_provider_key" ON "llm_provider_configs"("provider");

-- CreateIndex
CREATE INDEX "admin_audit_events_created" ON "admin_audit_events"("created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_events_target" ON "admin_audit_events"("target_type", "target_id");

-- AddForeignKey
ALTER TABLE "llm_provider_configs" ADD CONSTRAINT "llm_provider_configs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "llm_provider_configs" ADD CONSTRAINT "llm_provider_configs_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "llm_provider_state" ADD CONSTRAINT "llm_provider_state_active_config_id_fkey" FOREIGN KEY ("active_config_id") REFERENCES "llm_provider_configs"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "llm_provider_state" ADD CONSTRAINT "llm_provider_state_activated_by_fkey" FOREIGN KEY ("activated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "admin_audit_events" ADD CONSTRAINT "admin_audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- Checks (hand-written).
-- The managed provider set (REST contract 1.1.0 $defs.ManagedProvider).
ALTER TABLE "llm_provider_configs" ADD CONSTRAINT "llm_provider_configs_provider_ck"
    CHECK ("provider" IN ('xai', 'anthropic', 'openai', 'gemini', 'groq', 'local-rule'));
-- local-rule stores no key; every other provider stores all four parts
-- (12-byte AES-GCM nonce, 16-byte tag). The explicit IS NOT NULL on nonce and
-- tag matters: octet_length(NULL) = 12 is NULL, and a CHECK that evaluates to
-- NULL passes, so without them a keyed row with no nonce or tag would be accepted.
ALTER TABLE "llm_provider_configs" ADD CONSTRAINT "llm_key_parts" CHECK (
    ("provider" = 'local-rule' AND "key_ciphertext" IS NULL AND "key_nonce" IS NULL AND "key_tag" IS NULL AND "key_version" IS NULL)
    OR ("provider" <> 'local-rule' AND "key_ciphertext" IS NOT NULL AND "key_nonce" IS NOT NULL AND "key_tag" IS NOT NULL
        AND "key_version" IS NOT NULL AND octet_length("key_nonce") = 12 AND octet_length("key_tag") = 16)
);
-- Exactly one state row.
ALTER TABLE "llm_provider_state" ADD CONSTRAINT "llm_provider_state_singleton_ck" CHECK ("id" = 1);
ALTER TABLE "admin_audit_events" ADD CONSTRAINT "admin_audit_events_outcome_ck"
    CHECK ("outcome" IN ('success', 'refused', 'failed'));

-- Seed: no configuration active (NULL = the LLM_PROVIDER environment setting).
INSERT INTO "llm_provider_state" ("id") VALUES (1);
