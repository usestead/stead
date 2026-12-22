-- Hand-add FORCE ROW LEVEL SECURITY on mcp_owner_servers and mcp_owner_server_lists (add-owner-mcp-oauth D4, D9; db/AGENTS.md P1). Drizzle emits only ENABLE. After regeneration, restore the two FORCE statements at the end.
-- Both tables have one owner policy and no system policy, so a transaction with no identity sees no row. app_rls gets no privilege on them; the purge reaches a declaration only through the ON DELETE SET NULL reference of its header row.
CREATE TABLE "mcp_owner_server_lists" (
	"owner_user_id" text PRIMARY KEY,
	"generation" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_owner_server_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mcp_owner_servers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_user_id" text NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"auth_mode" text NOT NULL,
	"header_name" text,
	"header_credential_id" uuid,
	"resource" text,
	"issuer" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_owner_servers_auth_mode_check" CHECK ("auth_mode" in ('oauth', 'none', 'header')),
	CONSTRAINT "mcp_owner_servers_header_check" CHECK (("auth_mode" = 'header') = ("header_name" is not null) and ("auth_mode" = 'header' or "header_credential_id" is null)),
	CONSTRAINT "mcp_owner_servers_grant_key_check" CHECK (("resource" is null) = ("issuer" is null) and ("auth_mode" = 'oauth' or "resource" is null))
);
--> statement-breakpoint
ALTER TABLE "mcp_owner_servers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_owner_servers_name_unique" ON "mcp_owner_servers" ("owner_user_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_owner_servers_header_unique" ON "mcp_owner_servers" ("header_credential_id") WHERE "header_credential_id" is not null;--> statement-breakpoint
ALTER TABLE "mcp_owner_server_lists" ADD CONSTRAINT "mcp_owner_server_lists_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcp_owner_servers" ADD CONSTRAINT "mcp_owner_servers_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcp_owner_servers" ADD CONSTRAINT "mcp_owner_servers_7KLI9Ln5jEWs_fkey" FOREIGN KEY ("header_credential_id") REFERENCES "stored_credentials"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD CONSTRAINT "stored_credentials_mcp_header_check" CHECK ("kind" <> 'header' or ("service" = 'mcp' and "owner_user_id" is not null and "resource" is not null and "issuer" is null and "grant_generation" is null and "name" is null));--> statement-breakpoint
ALTER TABLE "stored_credentials" DROP CONSTRAINT "stored_credentials_kind_check", ADD CONSTRAINT "stored_credentials_kind_check" CHECK ("kind" in ('api_key', 'oauth', 'oauth_client', 'header'));--> statement-breakpoint
ALTER TABLE "stored_credentials" DROP CONSTRAINT "stored_credentials_mcp_shape_check", ADD CONSTRAINT "stored_credentials_mcp_shape_check" CHECK ("service" <> 'mcp' or "kind" = 'header' or ("kind" in ('oauth', 'oauth_client') and "issuer" is not null and "name" is null));--> statement-breakpoint
CREATE POLICY "mcp_owner_server_lists_owner" ON "mcp_owner_server_lists" AS PERMISSIVE FOR ALL TO public USING ("mcp_owner_server_lists"."owner_user_id" = current_setting('app.current_user_id', true)) WITH CHECK ("mcp_owner_server_lists"."owner_user_id" = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "mcp_owner_servers_owner" ON "mcp_owner_servers" AS PERMISSIVE FOR ALL TO public USING ("mcp_owner_servers"."owner_user_id" = current_setting('app.current_user_id', true)) WITH CHECK ("mcp_owner_servers"."owner_user_id" = current_setting('app.current_user_id', true));--> statement-breakpoint
ALTER TABLE "mcp_owner_servers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mcp_owner_server_lists" FORCE ROW LEVEL SECURITY;
