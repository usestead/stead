-- Two manual steps over the generated DDL (subagents design D1 and D6).
-- Regeneration must restore the column list of "chats_spawned_by_chat_owner_fk"
-- and the trigger at the end.
--
-- Drizzle cannot express `ON DELETE SET NULL (column)`. Without the list,
-- Postgres clears every referencing column, and "owner_user_id" is one of them
-- and is NOT NULL, so the deletion of a Chat with subagents would fail. The list
-- needs Postgres 15.
--
-- The trigger adds "spawned_by_chat_id" to the columns that notify open clients:
-- the deletion of the creator puts its subagents into the Chat list.
ALTER TABLE "chats" ADD COLUMN "spawned_by_chat_id" uuid;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "spawned_by_run_id" uuid;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "spawned_by_tool_call_id" text;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "spawn_permission_mode" text;--> statement-breakpoint
CREATE INDEX "chats_spawned_by_chat_id_idx" ON "chats" ("spawned_by_chat_id","created_at") WHERE "spawned_by_chat_id" is not null;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_spawned_by_chat_owner_fk" FOREIGN KEY ("spawned_by_chat_id","owner_user_id") REFERENCES "chats"("id","owner_user_id") ON DELETE SET NULL ("spawned_by_chat_id");--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_spawn_record_check" CHECK (("spawned_by_run_id" is null) = ("spawned_by_tool_call_id" is null) and ("spawned_by_run_id" is null) = ("spawn_permission_mode" is null) and ("spawned_by_chat_id" is null or "spawned_by_run_id" is not null));--> statement-breakpoint
CREATE OR REPLACE TRIGGER chats_notify_change
  AFTER INSERT OR DELETE OR UPDATE OF title, updated_at, archived_at, project_id, visibility, spawned_by_chat_id
  ON chats
  FOR EACH ROW
  EXECUTE FUNCTION llame_notify_change();
