-- Manual steps over the generated DDL (chat-to-chat-messaging design D2, D6).
-- Regeneration must keep this header and everything after the generated
-- "write_chains_owner" policy.
--
-- 1. Drizzle emits ENABLE but not FORCE ROW LEVEL SECURITY. FORCE is appended
--    for "write_chains", so even the application table owner needs the current
--    Owner identity to see a chain.
-- 2. The generator emits no data change. Before this migration a queue was
--    paused only because no Run was live to complete, so each Chat with a
--    pending owner item and no live Run gets the stored pause. The migration
--    runs with no Owner identity, so FORCE is lifted on the three tables that
--    the statement reads or writes, and restored after it. The statement may
--    run again: it leaves a Chat that is already paused unchanged.
-- 3. Drizzle cannot express CREATE FUNCTION or CREATE TRIGGER. The trigger on
--    "chats" sends the `chat_deliveries` pointer when the pause is set or
--    cleared, because the live `chat.deliveries` message reports the pause and
--    a Run that ends with only queue items pending changes no item. The
--    function is separate from `llame_notify_change`, whose `chats` branch
--    sends the Chat record. The payload holds the kind, the Owner id, and the
--    Chat id only, because NOTIFY is outside RLS. It is an invoker function
--    owned by `app`, not SECURITY DEFINER (P3 does not apply).
CREATE TABLE "write_chains" (
	"id" uuid PRIMARY KEY,
	"owner_user_id" text NOT NULL,
	"count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "write_chains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "write_chain_id" uuid;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "queue_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "write_chain_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
CREATE INDEX "chat_deliveries_write_chain_idx" ON "chat_deliveries" ("write_chain_id") WHERE "write_chain_id" is not null;--> statement-breakpoint
CREATE INDEX "runs_write_chain_id_idx" ON "runs" ("write_chain_id");--> statement-breakpoint
CREATE INDEX "write_chains_owner_idx" ON "write_chains" ("owner_user_id");--> statement-breakpoint
ALTER TABLE "write_chains" ADD CONSTRAINT "write_chains_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "write_chains_owner" ON "write_chains" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "write_chains" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE OR REPLACE FUNCTION stead_notify_queue_pause_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('llame_changes', jsonb_build_object(
    'k', 'chat_deliveries', 'owner', NEW.owner_user_id, 'chat', NEW.id)::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE OR REPLACE TRIGGER chats_notify_queue_pause
  AFTER UPDATE OF queue_paused_at
  ON chats
  FOR EACH ROW
  WHEN (OLD.queue_paused_at IS DISTINCT FROM NEW.queue_paused_at)
  EXECUTE FUNCTION stead_notify_queue_pause_change();--> statement-breakpoint
ALTER TABLE "chats" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_deliveries" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "runs" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "chats" SET "queue_paused_at" = now()
WHERE "queue_paused_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "chat_deliveries"
    WHERE "chat_deliveries"."chat_id" = "chats"."id"
      AND "chat_deliveries"."producer" = 'owner'
      AND "chat_deliveries"."state" = 'pending'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "runs"
    WHERE "runs"."chat_id" = "chats"."id"
      AND "runs"."status" NOT IN ('completed', 'failed', 'cancelled', 'expired')
  );--> statement-breakpoint
ALTER TABLE "chats" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "runs" FORCE ROW LEVEL SECURITY;
