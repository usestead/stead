-- Manual steps over the generated DDL (monitor registry, design D2). Forward-only;
-- a rollback restores the database backup taken just before this migration.
--
-- 1. Pending `monitor` deliveries are withdrawn. The generator cannot emit a
--    data update. Monitors last at most 2 h and the product has not launched,
--    so no monitor rows survive: `bash_monitors` is dropped without a copy, and
--    a pending delivery that names a dropped monitor would never be delivered.
--    The rows are withdrawn rather than deleted because a delivery assigned to
--    a wake Run (`run_id`, `delivered_message_id`) is what marks that Run as
--    monitor-only. Without it a surviving wake Run could reach the model with
--    no admitted notice, and a Bash job notice could attach to it.
--    The migration runs as the table owner without an Owner identity, so forced
--    row-level security would hide every row from the update. FORCE is lifted
--    for that one statement and restored; regeneration must keep both lines.
-- 2. Drizzle emits ENABLE but not FORCE. FORCE is appended for both new tables
--    so even the application table owner requires the current Owner identity.
ALTER TABLE "chat_deliveries" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "chat_deliveries" SET "state" = 'withdrawn', "updated_at" = now() WHERE "producer" = 'monitor' AND "state" = 'pending';--> statement-breakpoint
ALTER TABLE "chat_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bash_monitor_cursors" (
	"monitor_id" uuid PRIMARY KEY,
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"stdout_baseline" integer DEFAULT 0 NOT NULL,
	"stderr_baseline" integer DEFAULT 0 NOT NULL,
	"stdout_observed" integer DEFAULT 0 NOT NULL,
	"stderr_observed" integer DEFAULT 0 NOT NULL,
	"stdout_reported" integer DEFAULT 0 NOT NULL,
	"stderr_reported" integer DEFAULT 0 NOT NULL,
	"stdout_truncated" boolean DEFAULT false NOT NULL,
	"stderr_truncated" boolean DEFAULT false NOT NULL,
	CONSTRAINT "bash_monitor_cursors_cursor_order" CHECK (0 <= "stdout_baseline"
        and "stdout_baseline" <= "stdout_reported"
        and "stdout_reported" <= "stdout_observed"
        and 0 <= "stderr_baseline"
        and "stderr_baseline" <= "stderr_reported"
        and "stderr_reported" <= "stderr_observed")
);
--> statement-breakpoint
ALTER TABLE "bash_monitor_cursors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "monitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"source" text NOT NULL,
	"source_key" text NOT NULL,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"observed_at" timestamp with time zone,
	"observe_at" timestamp with time zone,
	"stale_reason" text,
	"stale_since" timestamp with time zone,
	"batch_id" uuid,
	"eligible_at" timestamp with time zone,
	CONSTRAINT "monitors_id_chat_owner_unique" UNIQUE("id","chat_id","owner_user_id"),
	CONSTRAINT "monitors_batch_identity_and_deadline" CHECK (("batch_id" is null) = ("eligible_at" is null))
);
--> statement-breakpoint
ALTER TABLE "monitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "bash_monitors_owner" ON "bash_monitors";--> statement-breakpoint
DROP TABLE "bash_monitors";--> statement-breakpoint
CREATE UNIQUE INDEX "monitors_one_active_source_idx" ON "monitors" ("chat_id","source_kind","source_key") WHERE "state" in ('starting', 'active', 'stale');--> statement-breakpoint
CREATE INDEX "monitors_chat_idx" ON "monitors" ("chat_id");--> statement-breakpoint
CREATE INDEX "monitors_observe_idx" ON "monitors" ("observe_at") WHERE "observe_at" is not null;--> statement-breakpoint
ALTER TABLE "bash_monitor_cursors" ADD CONSTRAINT "bash_monitor_cursors_monitor_fk" FOREIGN KEY ("monitor_id","chat_id","owner_user_id") REFERENCES "monitors"("id","chat_id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bash_monitor_cursors" ADD CONSTRAINT "bash_monitor_cursors_job_chat_owner_fk" FOREIGN KEY ("job_id","chat_id","owner_user_id") REFERENCES "chat_jobs"("id","chat_id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_chat_owner_fk" FOREIGN KEY ("chat_id","owner_user_id") REFERENCES "chats"("id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "bash_monitor_cursors_owner" ON "bash_monitor_cursors" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "monitors_owner" ON "monitors" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "bash_monitor_cursors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "monitors" FORCE ROW LEVEL SECURITY;
