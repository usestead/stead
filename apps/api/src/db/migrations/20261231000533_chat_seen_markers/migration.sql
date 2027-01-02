-- Manual steps over the generated DDL (unseen-chat-outcomes design D3-D5).
-- Regeneration must keep this header and everything after the generated
-- "chat_seen_markers_owner" policy.
--
-- 1. The generator emits no data change. Without a marker, each Chat with a
--    finished Run would read as unseen at the first start after the upgrade, so
--    each Chat starts at its latest turn Run. The migration runs with no user
--    identity, so FORCE is lifted on "runs", which the statement reads, and
--    restored after it. "chat_seen_markers" is not forced yet at that point.
-- 2. Drizzle emits ENABLE but not FORCE ROW LEVEL SECURITY. FORCE is appended
--    for "chat_seen_markers", so even the application table owner needs the
--    current user identity to see a marker.
-- 3. Drizzle cannot express CREATE FUNCTION or CREATE TRIGGER. The trigger sends
--    the existing `chat` pointer when a marker appears or moves, because the
--    live Chat record holds the unseen Run. The payload holds the kind, the user
--    id, and the Chat id only, because NOTIFY is outside RLS. It is an invoker
--    function owned by `app`, not SECURITY DEFINER (P3 does not apply). A marker
--    leaves only with its Chat, which sends its own notification.
CREATE TABLE "chat_seen_markers" (
	"user_id" text,
	"chat_id" uuid,
	"seen_run_id" uuid NOT NULL,
	CONSTRAINT "chat_seen_markers_pkey" PRIMARY KEY("user_id","chat_id")
);
--> statement-breakpoint
ALTER TABLE "chat_seen_markers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "chat_seen_markers_chat_id_idx" ON "chat_seen_markers" ("chat_id");--> statement-breakpoint
ALTER TABLE "chat_seen_markers" ADD CONSTRAINT "chat_seen_markers_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_seen_markers" ADD CONSTRAINT "chat_seen_markers_chat_id_chats_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "chat_seen_markers_owner" ON "chat_seen_markers" AS PERMISSIVE FOR ALL TO public USING (user_id = current_setting('app.current_user_id', true)) WITH CHECK (user_id = current_setting('app.current_user_id', true) AND chat_id IN (SELECT id FROM chats WHERE owner_user_id = current_setting('app.current_user_id', true)));--> statement-breakpoint
ALTER TABLE "runs" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "chat_seen_markers" ("user_id", "chat_id", "seen_run_id")
SELECT DISTINCT ON ("chat_id") "user_id", "chat_id", "id"
FROM "runs"
WHERE "kind" = 'turn'
ORDER BY "chat_id", "created_at" DESC, "id" DESC
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_seen_markers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE OR REPLACE FUNCTION stead_notify_chat_seen_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('llame_changes', jsonb_build_object(
    'k', 'chat', 'owner', NEW.user_id, 'chat', NEW.chat_id,
    'deleted', false)::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE OR REPLACE TRIGGER chat_seen_markers_notify_change
  AFTER INSERT OR UPDATE
  ON chat_seen_markers
  FOR EACH ROW
  EXECUTE FUNCTION stead_notify_chat_seen_change();
