CREATE INDEX "bash_monitor_cursors_job_idx" ON "bash_monitor_cursors" ("job_id");--> statement-breakpoint
CREATE INDEX "chat_deliveries_chat_idx" ON "chat_deliveries" ("chat_id");--> statement-breakpoint
CREATE INDEX "chat_jobs_artifact_idx" ON "chat_jobs" ("artifact_id") WHERE "artifact_id" is not null;