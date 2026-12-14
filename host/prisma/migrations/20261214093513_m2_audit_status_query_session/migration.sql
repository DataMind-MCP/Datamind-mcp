-- CreateEnum
CREATE TYPE "QuerySessionStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'ABORTED');

-- CreateEnum
CREATE TYPE "McpCallStatus" AS ENUM ('SUCCESS', 'ERROR', 'TIMEOUT', 'DENIED', 'INVALID');

-- AlterTable
ALTER TABLE "mcp_tool_audit_logs" ADD COLUMN     "session_id" UUID,
ADD COLUMN     "status" "McpCallStatus" NOT NULL DEFAULT 'SUCCESS';

-- AlterTable
ALTER TABLE "query_sessions" ADD COLUMN     "error_code" VARCHAR(64),
ADD COLUMN     "finished_at" TIMESTAMPTZ(6),
ADD COLUMN     "status" "QuerySessionStatus" NOT NULL DEFAULT 'RUNNING';

-- CreateIndex
CREATE INDEX "mcp_tool_audit_logs_status_created_at_idx" ON "mcp_tool_audit_logs"("status", "created_at");

-- CreateIndex
CREATE INDEX "mcp_tool_audit_logs_session_id_idx" ON "mcp_tool_audit_logs"("session_id");

-- CreateIndex
CREATE INDEX "query_sessions_status_created_at_idx" ON "query_sessions"("status", "created_at");

-- AddForeignKey
ALTER TABLE "mcp_tool_audit_logs" ADD CONSTRAINT "mcp_tool_audit_logs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "query_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: rows written before this migration.
-- Failed tool calls were recorded only through is_success.
UPDATE "mcp_tool_audit_logs" SET "status" = 'ERROR' WHERE "is_success" = false;
-- Sessions created before statuses existed are not running any more.
UPDATE "query_sessions" SET "status" = 'COMPLETED', "finished_at" = "updated_at" WHERE "finished_at" IS NULL;
