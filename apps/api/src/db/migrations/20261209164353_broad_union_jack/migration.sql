-- Drizzle emits ENABLE but not FORCE. Restore both FORCE statements on regeneration
-- so even the application table owner requires the current Owner identity.
CREATE TABLE "bash_monitor_wakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"used_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bash_monitor_wakes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bash_monitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"observed_at" timestamp with time zone,
	"observe_at" timestamp with time zone,
	"stdout_baseline" integer DEFAULT 0 NOT NULL,
	"stderr_baseline" integer DEFAULT 0 NOT NULL,
	"stdout_observed" integer DEFAULT 0 NOT NULL,
	"stderr_observed" integer DEFAULT 0 NOT NULL,
	"stdout_reported" integer DEFAULT 0 NOT NULL,
	"stderr_reported" integer DEFAULT 0 NOT NULL,
	"stdout_truncated" boolean DEFAULT false NOT NULL,
	"stderr_truncated" boolean DEFAULT false NOT NULL,
	"batch_id" uuid,
	"eligible_at" timestamp with time zone,
	CONSTRAINT "bash_monitors_cursor_order" CHECK (0 <= "stdout_baseline"
        and "stdout_baseline" <= "stdout_reported"
        and "stdout_reported" <= "stdout_observed"
        and 0 <= "stderr_baseline"
        and "stderr_baseline" <= "stderr_reported"
        and "stderr_reported" <= "stderr_observed"),
	CONSTRAINT "bash_monitors_batch_identity_and_deadline" CHECK (("batch_id" is null) = ("eligible_at" is null))
);
--> statement-breakpoint
ALTER TABLE "bash_monitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ALTER COLUMN "settings" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_jobs" ADD CONSTRAINT "chat_jobs_id_chat_owner_unique" UNIQUE("id","chat_id","owner_user_id");--> statement-breakpoint
CREATE INDEX "bash_monitor_wakes_chat_time_idx" ON "bash_monitor_wakes" ("chat_id","used_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bash_monitors_one_active_source_idx" ON "bash_monitors" ("job_id") WHERE "state" in ('starting', 'active', 'stale');--> statement-breakpoint
CREATE INDEX "bash_monitors_chat_idx" ON "bash_monitors" ("chat_id");--> statement-breakpoint
CREATE INDEX "bash_monitors_observe_idx" ON "bash_monitors" ("observe_at") WHERE "observe_at" is not null;--> statement-breakpoint
ALTER TABLE "bash_monitor_wakes" ADD CONSTRAINT "bash_monitor_wakes_chat_owner_fk" FOREIGN KEY ("chat_id","owner_user_id") REFERENCES "chats"("id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bash_monitors" ADD CONSTRAINT "bash_monitors_job_chat_owner_fk" FOREIGN KEY ("job_id","chat_id","owner_user_id") REFERENCES "chat_jobs"("id","chat_id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD CONSTRAINT "chat_deliveries_monitor_settings" CHECK (("producer" = 'monitor' and "settings" is null and "mode" = 'notice' and "sender_ref" is not null)
        or ("producer" <> 'monitor' and "settings" is not null));--> statement-breakpoint
CREATE POLICY "bash_monitor_wakes_owner" ON "bash_monitor_wakes" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "bash_monitors_owner" ON "bash_monitors" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "bash_monitor_wakes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bash_monitors" FORCE ROW LEVEL SECURITY;