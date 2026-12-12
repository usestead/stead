-- Manual step over the generated DDL (GitHub pull request monitors, design D2 and D4).
-- Drizzle emits ENABLE but not FORCE. FORCE is appended for all three new tables so
-- even the application table owner requires its identity: the Owner identity for
-- github_pull_request_monitors, and the app.github_system marker, set only by the
-- GitHub module, for the two shared tables. Regeneration must keep the three lines.
CREATE TABLE "github_pull_request_leases" (
	"monitor_id" uuid PRIMARY KEY,
	"credential_key" text NOT NULL,
	"pr_node_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "github_pull_request_leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "github_pull_request_monitors" (
	"monitor_id" uuid PRIMARY KEY,
	"owner_user_id" text NOT NULL,
	"chat_id" uuid NOT NULL,
	"pr_node_id" text NOT NULL,
	"credential_key" text NOT NULL,
	"baseline_at" timestamp with time zone NOT NULL,
	"disclosed" jsonb NOT NULL,
	"seen_item_ids" jsonb DEFAULT '[]' NOT NULL,
	"ci" jsonb DEFAULT '{}' NOT NULL,
	"pending" jsonb DEFAULT '[]' NOT NULL,
	"access_lost_at" timestamp with time zone,
	"gap_reason" text,
	"gap_start" timestamp with time zone,
	"gap_end" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "github_pull_request_monitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "github_pull_request_observations" (
	"credential_key" text,
	"pr_node_id" text,
	"url" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"next_poll_at" timestamp with time zone NOT NULL,
	"failure_reason" text,
	"failure_since" timestamp with time zone,
	CONSTRAINT "github_pull_request_observations_pk" PRIMARY KEY("credential_key","pr_node_id")
);
--> statement-breakpoint
ALTER TABLE "github_pull_request_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "github_pull_request_leases_pr_idx" ON "github_pull_request_leases" ("credential_key","pr_node_id");--> statement-breakpoint
ALTER TABLE "github_pull_request_monitors" ADD CONSTRAINT "github_pull_request_monitors_monitor_fk" FOREIGN KEY ("monitor_id","chat_id","owner_user_id") REFERENCES "monitors"("id","chat_id","owner_user_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "github_pull_request_leases_system" ON "github_pull_request_leases" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.github_system', true) = '1') WITH CHECK (current_setting('app.github_system', true) = '1');--> statement-breakpoint
CREATE POLICY "github_pull_request_monitors_owner" ON "github_pull_request_monitors" AS PERMISSIVE FOR ALL TO public USING (owner_user_id = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "github_pull_request_observations_system" ON "github_pull_request_observations" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.github_system', true) = '1') WITH CHECK (current_setting('app.github_system', true) = '1');--> statement-breakpoint
ALTER TABLE "github_pull_request_leases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "github_pull_request_monitors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "github_pull_request_observations" FORCE ROW LEVEL SECURITY;
