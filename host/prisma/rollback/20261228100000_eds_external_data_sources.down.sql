-- Reviewed rollback of 20261228100000_eds_external_data_sources
-- (docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md section 5.5).
--
-- NEVER run automatically. Not a Prisma migration (it lives outside
-- prisma/migrations on purpose). Before running it, with Project Owner approval:
--   1. stop every Host build that writes the new tables (roll the code back first);
--   2. take a pg_dump of the database;
--   3. export or delete the query sessions answered from an external source
--      (query_sessions.data_source_id IS NOT NULL): after this script they would
--      look like internal sessions, which EDS-4 forbids;
--   4. run with `prisma db execute --file <this file>`, then remove the migration
--      directory from the branch so `migrate deploy` does not re-apply it.
-- Consequences: every sealed credential, discovery, mapping and grant is lost;
-- admin_audit_events keeps all rows but loses its append-only triggers.

BEGIN;
DROP TRIGGER "query_sessions_source_guard" ON "query_sessions";
ALTER TABLE "query_sessions"
  DROP CONSTRAINT "query_sessions_connection_fkey",
  DROP CONSTRAINT "query_sessions_mapping_fkey",
  DROP CONSTRAINT "query_sessions_source_ck";
DROP INDEX "query_sessions_data_source";
ALTER TABLE "query_sessions"
  DROP COLUMN "data_source_id",
  DROP COLUMN "connection_version",
  DROP COLUMN "mapping_version",
  DROP COLUMN "data_source_as_of";

DROP TRIGGER "admin_audit_events_append_only" ON "admin_audit_events";
DROP TRIGGER "admin_audit_events_no_truncate" ON "admin_audit_events";
ALTER TABLE "admin_audit_events" DROP CONSTRAINT "admin_audit_events_target_type_ck";

-- One statement resolves the foreign keys among the five tables; their triggers go with them.
DROP TABLE "data_source_grants", "data_source_mapping_versions", "data_source_discoveries",
           "data_source_connection_versions", "data_sources";

DROP FUNCTION "admin_audit_events_append_only"(), "data_source_connection_versions_guard"(),
              "data_source_mapping_versions_guard"(), "data_source_discoveries_guard"(),
              "data_sources_guard"(), "query_sessions_source_guard"(), "datamind_refuse_truncate"();

-- Manual history edit; needs the Project Owner's approval at rollback time.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261228100000_eds_external_data_sources';
COMMIT;
