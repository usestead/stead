-- Hand-add FORCE ROW LEVEL SECURITY on mcp_oauth_logins and mcp_grant_bindings (add-owner-mcp-oauth D6, D8; db/AGENTS.md P1). Drizzle emits only ENABLE. After regeneration, restore the two FORCE statements at the end.
-- Both tables have one owner policy and no system policy, so a transaction with no identity sees no row. app_rls gets no privilege on them.
CREATE TABLE "mcp_grant_bindings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"machine" text NOT NULL,
	"root_path" text NOT NULL,
	"server_name" text NOT NULL,
	"resource" text NOT NULL,
	"issuer" text NOT NULL,
	"definition_digest" text NOT NULL,
	"digest_key_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_grant_bindings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mcp_oauth_logins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"state_hash" text NOT NULL,
	"server_name" text NOT NULL,
	"resource" text NOT NULL,
	"resource_key" text NOT NULL,
	"issuer" text NOT NULL,
	"issuer_metadata" jsonb NOT NULL,
	"redirect_uri" text NOT NULL,
	"client_source" text NOT NULL,
	"client_id" text NOT NULL,
	"token_endpoint_auth_method" text NOT NULL,
	"registration_id" uuid,
	"registration_version" bigint,
	"verifier_key_id" text NOT NULL,
	"verifier" bytea NOT NULL,
	"definition_digest" text NOT NULL,
	"digest_key_id" text NOT NULL,
	"grant_id" uuid,
	"grant_generation" integer,
	"machine" text,
	"root_path" text,
	"chat_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_logins_client_source_check" CHECK ("client_source" in ('configured', 'document', 'registered')),
	CONSTRAINT "mcp_oauth_logins_registration_check" CHECK (("registration_id" is null) = ("registration_version" is null)),
	CONSTRAINT "mcp_oauth_logins_grant_check" CHECK (("grant_id" is null) = ("grant_generation" is null)),
	CONSTRAINT "mcp_oauth_logins_target_check" CHECK (("machine" is null) = ("root_path" is null))
);
--> statement-breakpoint
ALTER TABLE "mcp_oauth_logins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_grant_bindings_unique" ON "mcp_grant_bindings" ("owner_user_id","machine","root_path","resource","issuer","digest_key_id","definition_digest");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_logins_state_hash_unique" ON "mcp_oauth_logins" ("state_hash");--> statement-breakpoint
ALTER TABLE "mcp_grant_bindings" ADD CONSTRAINT "mcp_grant_bindings_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcp_oauth_logins" ADD CONSTRAINT "mcp_oauth_logins_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcp_oauth_logins" ADD CONSTRAINT "mcp_oauth_logins_chat_id_chats_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "mcp_grant_bindings_owner" ON "mcp_grant_bindings" AS PERMISSIVE FOR ALL TO public USING ("mcp_grant_bindings"."owner_user_id" = current_setting('app.current_user_id', true)) WITH CHECK ("mcp_grant_bindings"."owner_user_id" = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "mcp_oauth_logins_owner" ON "mcp_oauth_logins" AS PERMISSIVE FOR ALL TO public USING ("mcp_oauth_logins"."owner_user_id" = current_setting('app.current_user_id', true)) WITH CHECK ("mcp_oauth_logins"."owner_user_id" = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "mcp_grant_bindings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mcp_oauth_logins" FORCE ROW LEVEL SECURITY;
