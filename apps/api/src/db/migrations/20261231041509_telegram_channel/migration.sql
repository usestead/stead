-- One manual step over the generated DDL: the last three statements force row
-- level security on the new tables, which Drizzle cannot emit. Without it the
-- table owner `app` would bypass every policy. Regeneration must restore them.
CREATE TABLE "telegram_bots" (
	"id" text PRIMARY KEY,
	"username" text NOT NULL,
	"next_offset" bigint,
	"offset_stored_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_bots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "telegram_link_codes" (
	"owner_user_id" text PRIMARY KEY,
	"code_hash" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_link_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "telegram_links" (
	"owner_user_id" text PRIMARY KEY,
	"identity_id" uuid NOT NULL UNIQUE,
	"display_name" text NOT NULL,
	"current_chat_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "owner_surface" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "external_identities_id_user_unique" ON "external_identities" ("id","user_id");--> statement-breakpoint
ALTER TABLE "telegram_link_codes" ADD CONSTRAINT "telegram_link_codes_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_identity_owner_fk" FOREIGN KEY ("identity_id","owner_user_id") REFERENCES "external_identities"("id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_owner_surface_check" CHECK ("owner_surface" IN ('web', 'telegram'));--> statement-breakpoint
CREATE POLICY "external_identities_channel" ON "external_identities" AS PERMISSIVE FOR SELECT TO public USING (provider = current_setting('app.channel_ingress', true));--> statement-breakpoint
CREATE POLICY "telegram_bots_channel" ON "telegram_bots" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.channel_ingress', true) = 'telegram') WITH CHECK (current_setting('app.channel_ingress', true) = 'telegram');--> statement-breakpoint
CREATE POLICY "telegram_link_codes_owner" ON "telegram_link_codes" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "telegram_link_codes_channel" ON "telegram_link_codes" AS PERMISSIVE FOR SELECT TO public USING (current_setting('app.channel_ingress', true) = 'telegram');--> statement-breakpoint
CREATE POLICY "telegram_links_owner" ON "telegram_links" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "telegram_bots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telegram_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telegram_link_codes" FORCE ROW LEVEL SECURITY;
