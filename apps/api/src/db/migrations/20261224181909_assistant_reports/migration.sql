-- Manual step over the generated DDL (assistant-reports design D1): Drizzle
-- emits ENABLE but not FORCE ROW LEVEL SECURITY. FORCE is appended so even the
-- application table owner needs the current Owner identity to see a report.
-- Regeneration must keep the final FORCE line.
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY,
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"message_id" uuid,
	"tool_call_id" text NOT NULL,
	"type" text NOT NULL,
	"description" text NOT NULL,
	"model_id" text NOT NULL,
	"stead_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_type" CHECK ("type" in ('tool', 'configuration', 'model', 'context', 'prompt_injection', 'other')),
	CONSTRAINT "reports_description_length" CHECK (char_length("description") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "reports_run_idx" ON "reports" ("run_id");--> statement-breakpoint
CREATE INDEX "reports_owner_id_idx" ON "reports" ("owner_user_id","id");--> statement-breakpoint
CREATE INDEX "reports_chat_idx" ON "reports" ("chat_id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_chat_owner_fk" FOREIGN KEY ("chat_id","owner_user_id") REFERENCES "chats"("id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "reports_owner" ON "reports" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "reports" FORCE ROW LEVEL SECURITY;
