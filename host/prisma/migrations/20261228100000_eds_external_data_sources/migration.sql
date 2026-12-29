-- External Data Sources Extension (P9-03): source registry, connection versions,
-- discoveries, mapping versions, grants, session provenance and append-only
-- protection. Reviewed in docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md
-- section 5 (Stage 0, approved 2026-12-27).
--
-- Additive only: five new tables, four nullable query_sessions columns, CHECKs,
-- two deferrable foreign keys, seven trigger functions and their triggers. No
-- existing row changes. Two additions beyond the Stage 0 DDL, approved with the
-- extension prompt: data_sources.allow_ai_processing (default false) and
-- query_sessions.data_source_as_of (EDS-4 provenance).
--
-- Generated with `prisma migrate diff --from-schema <previous schema>
-- --to-schema prisma/schema.prisma --script` (no database), then the
-- hand-written part below the marker: CHECKs, the DEFERRABLE current-version
-- foreign keys and the triggers, none of which Prisma models.
--
-- Rollback: never automatic. The reviewed down script and its consequences are
-- in the decision record section 5.5 (sealed credentials, mappings and session
-- provenance are lost; audit rows stay).

-- AlterTable
ALTER TABLE "query_sessions" ADD COLUMN     "connection_version" INTEGER,
ADD COLUMN     "data_source_as_of" TIMESTAMPTZ(6),
ADD COLUMN     "data_source_id" UUID,
ADD COLUMN     "mapping_version" INTEGER;

-- CreateTable
CREATE TABLE "data_sources" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "engine" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'draft',
    "current_connection_version" INTEGER,
    "current_mapping_version" INTEGER,
    "allow_ai_processing" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "disabled_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "data_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_source_connection_versions" (
    "source_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "sealed_secret" BYTEA,
    "secret_nonce" BYTEA,
    "secret_tag" BYTEA,
    "key_version" VARCHAR(32),
    "inspection" JSONB,
    "inspected_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_source_connection_versions_pkey" PRIMARY KEY ("source_id","version")
);

-- CreateTable
CREATE TABLE "data_source_discoveries" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "connection_version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_source_discoveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_source_mapping_versions" (
    "source_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "connection_version" INTEGER NOT NULL,
    "discovery_id" UUID NOT NULL,
    "mapping" JSONB NOT NULL,
    "validation" JSONB,
    "capabilities" VARCHAR(48)[] DEFAULT ARRAY[]::VARCHAR(48)[],
    "legacy_profile" BOOLEAN NOT NULL DEFAULT false,
    "validated_at" TIMESTAMPTZ(6),
    "tested_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_source_mapping_versions_pkey" PRIMARY KEY ("source_id","version")
);

-- CreateTable
CREATE TABLE "data_source_grants" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "role" VARCHAR(16),
    "user_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_source_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "data_sources_name_key" ON "data_sources"("name");

-- CreateIndex
CREATE INDEX "data_source_discoveries_source" ON "data_source_discoveries"("source_id", "created_at" DESC);

-- CreateIndex (NULLs are distinct in a unique index, so one row per role and one per user)
CREATE UNIQUE INDEX "data_source_grants_role" ON "data_source_grants"("source_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "data_source_grants_user" ON "data_source_grants"("source_id", "user_id");

-- CreateIndex
CREATE INDEX "query_sessions_data_source" ON "query_sessions"("data_source_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "query_sessions" ADD CONSTRAINT "query_sessions_connection_fkey" FOREIGN KEY ("data_source_id", "connection_version") REFERENCES "data_source_connection_versions"("source_id", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "query_sessions" ADD CONSTRAINT "query_sessions_mapping_fkey" FOREIGN KEY ("data_source_id", "mapping_version") REFERENCES "data_source_mapping_versions"("source_id", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_sources" ADD CONSTRAINT "data_sources_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_connection_versions" ADD CONSTRAINT "dscv_source_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_connection_versions" ADD CONSTRAINT "dscv_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_discoveries" ADD CONSTRAINT "dsd_connection_fkey" FOREIGN KEY ("source_id", "connection_version") REFERENCES "data_source_connection_versions"("source_id", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_discoveries" ADD CONSTRAINT "dsd_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_mapping_versions" ADD CONSTRAINT "dsmv_source_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_mapping_versions" ADD CONSTRAINT "dsmv_connection_fkey" FOREIGN KEY ("source_id", "connection_version") REFERENCES "data_source_connection_versions"("source_id", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_mapping_versions" ADD CONSTRAINT "dsmv_discovery_fkey" FOREIGN KEY ("discovery_id") REFERENCES "data_source_discoveries"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_mapping_versions" ADD CONSTRAINT "dsmv_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_grants" ADD CONSTRAINT "dsg_source_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_grants" ADD CONSTRAINT "dsg_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "data_source_grants" ADD CONSTRAINT "dsg_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- ===================== hand-written below this marker =====================

-- The current versions of a source must exist; deferred so a transaction can
-- insert the versions and point at them in either order.
ALTER TABLE "data_sources"
  ADD CONSTRAINT "data_sources_current_connection_fkey" FOREIGN KEY ("id", "current_connection_version")
      REFERENCES "data_source_connection_versions"("source_id", "version") DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "data_sources_current_mapping_fkey" FOREIGN KEY ("id", "current_mapping_version")
      REFERENCES "data_source_mapping_versions"("source_id", "version") DEFERRABLE INITIALLY DEFERRED;

-- Checks
ALTER TABLE "data_sources"
  ADD CONSTRAINT "data_sources_engine_ck" CHECK ("engine" IN ('postgresql', 'supabase', 'mongodb')),
  ADD CONSTRAINT "data_sources_status_ck" CHECK ("status" IN ('draft', 'active', 'disabled', 'deleted')),
  ADD CONSTRAINT "data_sources_name_ck" CHECK (char_length("name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "data_sources_active_ck" CHECK ("status" <> 'active' OR ("current_connection_version" IS NOT NULL AND "current_mapping_version" IS NOT NULL)),
  ADD CONSTRAINT "data_sources_deleted_ck" CHECK (("status" = 'deleted') = ("deleted_at" IS NOT NULL));

ALTER TABLE "data_source_connection_versions"
  ADD CONSTRAINT "dscv_version_ck" CHECK ("version" >= 1),
  -- All four secret parts present (exact nonce and tag sizes) or all four purged.
  -- IS NOT NULL is tested explicitly: octet_length(NULL) = 12 is NULL, which a CHECK accepts.
  ADD CONSTRAINT "dscv_secret_parts_ck" CHECK (
        ("sealed_secret" IS NULL AND "secret_nonce" IS NULL AND "secret_tag" IS NULL AND "key_version" IS NULL)
     OR ("sealed_secret" IS NOT NULL AND "secret_nonce" IS NOT NULL AND "secret_tag" IS NOT NULL AND "key_version" IS NOT NULL
         AND octet_length("secret_nonce") = 12 AND octet_length("secret_tag") = 16
         AND octet_length("sealed_secret") BETWEEN 1 AND 2048
         AND "key_version" ~ '^v[0-9]{1,6}$'));

ALTER TABLE "data_source_mapping_versions"
  ADD CONSTRAINT "dsmv_version_ck" CHECK ("version" >= 1),
  ADD CONSTRAINT "dsmv_capabilities_ck" CHECK ("capabilities" IS NOT NULL);

ALTER TABLE "data_source_grants"
  ADD CONSTRAINT "dsg_role_ck" CHECK ("role" IS NULL OR "role" IN ('ADMIN', 'DATA_ANALYST', 'VIEWER')),
  ADD CONSTRAINT "dsg_target_ck" CHECK (("role" IS NULL) <> ("user_id" IS NULL));

ALTER TABLE "query_sessions"
  ADD CONSTRAINT "query_sessions_source_ck" CHECK (
        ("data_source_id" IS NULL) = ("connection_version" IS NULL)
    AND ("data_source_id" IS NULL) = ("mapping_version" IS NULL)
    AND ("data_source_id" IS NULL OR "data_source_as_of" IS NOT NULL));

-- Validates the existing rows: today only llm_provider rows exist.
ALTER TABLE "admin_audit_events"
  ADD CONSTRAINT "admin_audit_events_target_type_ck" CHECK ("target_type" IN ('llm_provider', 'data_source', 'user'));

-- Append-only protection. The Host role owns these tables, so GRANTs cannot
-- restrict it; triggers fire for the owner too. A privileged owner can still
-- disable or drop them (documented residual risk; the Host readiness check
-- reports missing or disabled triggers and source mutations then fail closed).

-- TRUNCATE skips row triggers, so each protected table also gets a statement
-- trigger. Allowed only in databases whose name ends in _test (DB tests).
CREATE FUNCTION "datamind_refuse_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF right(current_database(), 5) = '_test' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'TRUNCATE of % is not allowed', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

-- admin_audit_events: no UPDATE or DELETE, except the actor foreign key's
-- ON DELETE SET NULL (an UPDATE that only changes actor_id from a value to NULL).
CREATE FUNCTION "admin_audit_events_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."actor_id" IS NOT NULL AND NEW."actor_id" IS NULL
     AND (to_jsonb(NEW) - 'actor_id') = (to_jsonb(OLD) - 'actor_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'admin_audit_events is append-only (%)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

-- Connection versions: immutable except inspection, inspected_at, a purge (all
-- four secret columns to NULL), a reseal (all four replaced) and created_by to NULL.
CREATE FUNCTION "data_source_connection_versions_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['inspection', 'inspected_at', 'sealed_secret', 'secret_nonce', 'secret_tag', 'key_version', 'created_by'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'connection versions cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - free) <> (to_jsonb(OLD) - free)
     OR (NEW."created_by" IS DISTINCT FROM OLD."created_by" AND NEW."created_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'connection version columns are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."sealed_secret" IS NULL AND NEW."sealed_secret" IS NOT NULL THEN
    RAISE EXCEPTION 'a purged secret cannot be restored' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Mapping versions: immutable except the validation results, and those only
-- while the version is not the source's current mapping; created_by to NULL.
CREATE FUNCTION "data_source_mapping_versions_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  results text[] := ARRAY['validation', 'capabilities', 'legacy_profile', 'validated_at', 'tested_at'];
  current_version integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'mapping versions cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - results - 'created_by') <> (to_jsonb(OLD) - results - 'created_by')
     OR (NEW."created_by" IS DISTINCT FROM OLD."created_by" AND NEW."created_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'mapping version columns are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'created_by') <> (to_jsonb(OLD) - 'created_by') THEN
    -- FOR SHARE waits for a concurrent activation of this source to commit.
    SELECT "current_mapping_version" INTO current_version FROM "data_sources" WHERE "id" = OLD."source_id" FOR SHARE;
    IF current_version IS NOT DISTINCT FROM OLD."version" THEN
      RAISE EXCEPTION 'the current mapping version cannot change' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Discoveries: immutable except created_by to NULL.
CREATE FUNCTION "data_source_discoveries_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
     AND NEW."created_by" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'discoveries are append-only (%)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

-- Sources: soft delete only; id, engine and created_at fixed; a deleted source is final.
CREATE FUNCTION "data_sources_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'data sources are soft-deleted only' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."engine" <> OLD."engine" OR NEW."created_at" <> OLD."created_at"
     OR (NEW."created_by" IS DISTINCT FROM OLD."created_by" AND NEW."created_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'data source identity columns are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'deleted'
     AND (to_jsonb(NEW) - 'created_by') <> (to_jsonb(OLD) - 'created_by') THEN
    RAISE EXCEPTION 'a deleted data source cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Session provenance: set at insert, never changed.
CREATE FUNCTION "query_sessions_source_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."data_source_id", NEW."connection_version", NEW."mapping_version", NEW."data_source_as_of")
     IS DISTINCT FROM (OLD."data_source_id", OLD."connection_version", OLD."mapping_version", OLD."data_source_as_of") THEN
    RAISE EXCEPTION 'session data source is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "admin_audit_events_append_only" BEFORE UPDATE OR DELETE ON "admin_audit_events"
  FOR EACH ROW EXECUTE FUNCTION "admin_audit_events_append_only"();
CREATE TRIGGER "data_source_connection_versions_guard" BEFORE UPDATE OR DELETE ON "data_source_connection_versions"
  FOR EACH ROW EXECUTE FUNCTION "data_source_connection_versions_guard"();
CREATE TRIGGER "data_source_mapping_versions_guard" BEFORE UPDATE OR DELETE ON "data_source_mapping_versions"
  FOR EACH ROW EXECUTE FUNCTION "data_source_mapping_versions_guard"();
CREATE TRIGGER "data_source_discoveries_guard" BEFORE UPDATE OR DELETE ON "data_source_discoveries"
  FOR EACH ROW EXECUTE FUNCTION "data_source_discoveries_guard"();
CREATE TRIGGER "data_sources_guard" BEFORE UPDATE OR DELETE ON "data_sources"
  FOR EACH ROW EXECUTE FUNCTION "data_sources_guard"();
CREATE TRIGGER "query_sessions_source_guard" BEFORE UPDATE OF "data_source_id", "connection_version", "mapping_version", "data_source_as_of" ON "query_sessions"
  FOR EACH ROW EXECUTE FUNCTION "query_sessions_source_guard"();

CREATE TRIGGER "admin_audit_events_no_truncate" BEFORE TRUNCATE ON "admin_audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_sources_no_truncate" BEFORE TRUNCATE ON "data_sources"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_source_connection_versions_no_truncate" BEFORE TRUNCATE ON "data_source_connection_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_source_discoveries_no_truncate" BEFORE TRUNCATE ON "data_source_discoveries"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_source_mapping_versions_no_truncate" BEFORE TRUNCATE ON "data_source_mapping_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
