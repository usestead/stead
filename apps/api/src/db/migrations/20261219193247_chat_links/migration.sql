-- Manual step over the generated DDL (chat-links design D1): Drizzle emits
-- ENABLE but not FORCE ROW LEVEL SECURITY. FORCE is appended so even the
-- application table owner needs the current Owner identity to see a link.
-- Regeneration must keep the final FORCE line.
CREATE TABLE "chat_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"url" text NOT NULL,
	"link_key" text NOT NULL,
	"origin" text NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_links_chat_link_key_unique" UNIQUE("chat_id","link_key"),
	CONSTRAINT "chat_links_origin" CHECK ("origin" in ('tool', 'owner')),
	CONSTRAINT "chat_links_tool_run" CHECK (("origin" = 'tool') = ("run_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "chat_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_links" ADD CONSTRAINT "chat_links_chat_owner_fk" FOREIGN KEY ("chat_id","owner_user_id") REFERENCES "chats"("id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "chat_links_owner" ON "chat_links" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "chat_links" FORCE ROW LEVEL SECURITY;
