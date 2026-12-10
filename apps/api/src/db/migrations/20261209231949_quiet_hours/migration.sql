-- quiet-hours. Drizzle-generated, then hand-appends FORCE ROW LEVEL SECURITY for
-- quiet_hours (pattern P1). Without it the owning `app` role bypasses all four
-- owner policies, which in a single-role self-hosted deployment means no
-- isolation at all on a table of owner wellbeing preferences. Re-add the
-- statement if this migration is regenerated.
CREATE TABLE "quiet_hours" (
	"user_id" text PRIMARY KEY,
	"start_minute" smallint NOT NULL,
	"end_minute" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiet_hours_start_minute_check" CHECK ("start_minute" between 0 and 1439 and "start_minute" % 15 = 0),
	CONSTRAINT "quiet_hours_end_minute_check" CHECK ("end_minute" between 0 and 1439 and "end_minute" % 15 = 0),
	CONSTRAINT "quiet_hours_bounds_differ_check" CHECK ("start_minute" <> "end_minute")
);
--> statement-breakpoint
ALTER TABLE "quiet_hours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quiet_hours" ADD CONSTRAINT "quiet_hours_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "quiet_hours_owner_select" ON "quiet_hours" AS PERMISSIVE FOR SELECT TO public USING (user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "quiet_hours_owner_insert" ON "quiet_hours" AS PERMISSIVE FOR INSERT TO public WITH CHECK (user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "quiet_hours_owner_update" ON "quiet_hours" AS PERMISSIVE FOR UPDATE TO public USING (user_id = current_setting('app.current_user_id', true)) WITH CHECK (user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "quiet_hours_owner_delete" ON "quiet_hours" AS PERMISSIVE FOR DELETE TO public USING (user_id = current_setting('app.current_user_id', true));
--> statement-breakpoint
-- HAND-APPENDED (quiet-hours). Drizzle's `.enableRLS()` emits only ENABLE;
-- without FORCE the table OWNER bypasses every policy above, and `app` owns
-- every table in a self-hosted single-role deployment. Same exception as
-- personalization. Re-add this statement if this migration is regenerated.
ALTER TABLE "quiet_hours" FORCE ROW LEVEL SECURITY;
