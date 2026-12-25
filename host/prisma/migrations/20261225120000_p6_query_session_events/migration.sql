-- P6-06: stored observable trace of an analytics query session.
-- Additive only: one new table, no change to existing tables or rows. Sessions
-- recorded before this migration simply have no events (trace "available: false").
-- Generated with `prisma migrate diff` from the previous schema; the CHECK
-- constraints at the end are added by hand (Prisma does not model them).

-- CreateTable
CREATE TABLE "query_session_events" (
    "session_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "type" VARCHAR(16) NOT NULL,
    "stage" VARCHAR(32),
    "step" INTEGER,
    "tools" VARCHAR(100)[] DEFAULT ARRAY[]::VARCHAR(100)[],
    "tool" VARCHAR(100),
    "status" VARCHAR(16),
    "duration_ms" INTEGER,
    "summary" VARCHAR(200),
    "http_status" INTEGER,
    "code" VARCHAR(64),
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "query_session_events_pkey" PRIMARY KEY ("session_id","seq")
);

-- AddForeignKey
ALTER TABLE "query_session_events" ADD CONSTRAINT "query_session_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "query_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Bounds (hand-written): at most 100 events per session, known types and statuses.
ALTER TABLE "query_session_events" ADD CONSTRAINT "query_session_events_seq_ck" CHECK ("seq" BETWEEN 1 AND 100);
ALTER TABLE "query_session_events" ADD CONSTRAINT "query_session_events_type_ck" CHECK ("type" IN ('progress', 'tool', 'completed', 'error'));
ALTER TABLE "query_session_events" ADD CONSTRAINT "query_session_events_status_ck" CHECK ("status" IS NULL OR "status" IN ('success', 'error', 'timeout', 'denied', 'invalid'));
ALTER TABLE "query_session_events" ADD CONSTRAINT "query_session_events_numbers_ck" CHECK (
    ("step" IS NULL OR "step" >= 1)
    AND ("duration_ms" IS NULL OR "duration_ms" >= 0)
    AND ("http_status" IS NULL OR "http_status" BETWEEN 400 AND 599)
);
