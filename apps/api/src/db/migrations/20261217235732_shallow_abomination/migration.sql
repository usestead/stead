-- Add the MCP grant and client-registration columns, keys, and checks to stored_credentials; existing Codex and static rows keep every column null and are not rewritten.
-- The generator cannot emit FORCE RLS and does not re-emit it for an altered table. FORCE is restated last so the table stays forced for the table owner; regeneration must keep it.
ALTER TABLE "stored_credentials" ADD COLUMN "resource" text;--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD COLUMN "issuer" text;--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD COLUMN "grant_generation" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "stored_credentials_mcp_installation_grant_unique" ON "stored_credentials" ("resource","issuer") WHERE "service" = 'mcp' and "kind" = 'oauth' and "owner_user_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "stored_credentials_mcp_owner_grant_unique" ON "stored_credentials" ("owner_user_id","resource","issuer") WHERE "service" = 'mcp' and "kind" = 'oauth' and "owner_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "stored_credentials_mcp_client_unique" ON "stored_credentials" ("issuer") WHERE "service" = 'mcp' and "kind" = 'oauth_client';--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD CONSTRAINT "stored_credentials_mcp_shape_check" CHECK ("service" <> 'mcp' or ("kind" in ('oauth', 'oauth_client') and "issuer" is not null and "name" is null));--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD CONSTRAINT "stored_credentials_mcp_grant_check" CHECK ("service" <> 'mcp' or "kind" <> 'oauth' or ("resource" is not null and "grant_generation" is not null));--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD CONSTRAINT "stored_credentials_mcp_client_check" CHECK ("kind" <> 'oauth_client' or ("service" = 'mcp' and "resource" is null and "owner_user_id" is null and "grant_generation" is null));--> statement-breakpoint
ALTER TABLE "stored_credentials" ADD CONSTRAINT "stored_credentials_non_mcp_check" CHECK ("service" = 'mcp' or ("resource" is null and "issuer" is null and "grant_generation" is null));--> statement-breakpoint
ALTER TABLE "stored_credentials" DROP CONSTRAINT "stored_credentials_service_check", ADD CONSTRAINT "stored_credentials_service_check" CHECK ("service" in ('static', 'openai-codex', 'mcp'));--> statement-breakpoint
ALTER TABLE "stored_credentials" DROP CONSTRAINT "stored_credentials_kind_check", ADD CONSTRAINT "stored_credentials_kind_check" CHECK ("kind" in ('api_key', 'oauth', 'oauth_client'));--> statement-breakpoint
ALTER TABLE "stored_credentials" FORCE ROW LEVEL SECURITY;
