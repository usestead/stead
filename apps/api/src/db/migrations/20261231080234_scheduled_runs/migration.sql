-- Hand-add the forced row security of the new table, the discovery function of due schedules, and the app_rls privileges it needs (scheduled-runs D2). Drizzle cannot emit FORCE ROW LEVEL SECURITY, functions, or GRANT/REVOKE statements. After regeneration, restore everything after the generated policy.
-- stead_due_schedules is SECURITY DEFINER with a pinned search_path, becomes owned by app_rls in docker/postgres/rls-function-owner.sql, and refuses to run until then, so an unprovisioned database reports the fault instead of finding nothing.
-- It returns ids only. The caller then acts as the owner of each row, under row security.
ALTER TYPE "run_origin" ADD VALUE 'schedule';--> statement-breakpoint
CREATE TABLE "chat_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"title" text NOT NULL,
	"prompt" text NOT NULL,
	"at" text,
	"cron" text,
	"time_zone" text NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"paused_at" timestamp with time zone,
	"problem" text,
	"problem_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_schedules_chat_seq_unique" UNIQUE("chat_id","seq"),
	CONSTRAINT "chat_schedules_one_rule" CHECK (("at" is null) <> ("cron" is null)),
	CONSTRAINT "chat_schedules_problem" CHECK ("problem" in ('no_mode', 'no_model')),
	CONSTRAINT "chat_schedules_problem_time" CHECK (("problem" is null) = ("problem_at" is null))
);
--> statement-breakpoint
ALTER TABLE "chat_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "schedule_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "chat_schedules_due_idx" ON "chat_schedules" ("next_at") WHERE "paused_at" is null;--> statement-breakpoint
CREATE INDEX "chat_schedules_owner_idx" ON "chat_schedules" ("owner_user_id");--> statement-breakpoint
ALTER TABLE "chat_schedules" ADD CONSTRAINT "chat_schedules_chat_owner_fk" FOREIGN KEY ("chat_id","owner_user_id") REFERENCES "chats"("id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "chat_schedules_owner" ON "chat_schedules" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "chat_schedules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION stead_due_schedules()
RETURNS TABLE (schedule_id uuid, schedule_owner_user_id text)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
BEGIN
  -- Inside SECURITY DEFINER, current_user is the function owner.
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r WHERE r.rolname = current_user AND r.rolbypassrls
  ) THEN
    RAISE EXCEPTION 'stead_due_schedules is not provisioned'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT s.id, s.owner_user_id
    FROM chat_schedules s
    WHERE s.paused_at IS NULL
      AND s.next_at <= now()
      AND (s.problem_at IS NULL OR s.problem_at <= now() - interval '15 minutes')
      AND NOT EXISTS (
        SELECT 1 FROM runs r
        WHERE r.chat_id = s.chat_id
          AND r.status NOT IN ('completed', 'failed', 'cancelled', 'expired')
      )
    ORDER BY s.next_at, s.id;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stead_due_schedules() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stead_due_schedules() TO app;--> statement-breakpoint
GRANT SELECT (id, owner_user_id, chat_id, next_at, paused_at, problem_at) ON chat_schedules TO app_rls;--> statement-breakpoint
GRANT SELECT (chat_id, status) ON runs TO app_rls;
