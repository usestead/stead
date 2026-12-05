ALTER TABLE "sessions" ADD COLUMN "activity_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "activity_ip" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "activity_user_agent" text;