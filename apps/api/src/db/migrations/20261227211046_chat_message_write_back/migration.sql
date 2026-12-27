ALTER TABLE "chat_deliveries" ADD COLUMN "write_back" boolean;--> statement-breakpoint
-- Manual step: a written message stored before this column gets `false`, or the
-- check below refuses the table. The generator emits no data statement. The
-- migrator has no tenant identity, so forced RLS is lifted for the statement
-- (src/db/AGENTS.md P2). Restore the three statements after a regeneration.
ALTER TABLE "chat_deliveries" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "chat_deliveries" SET "write_back" = false WHERE "message_kind" = 'written';--> statement-breakpoint
ALTER TABLE "chat_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_deliveries" DROP CONSTRAINT "chat_deliveries_chat_message", ADD CONSTRAINT "chat_deliveries_chat_message" CHECK (case when "producer" = 'chat' then "mode" = 'chat'
          and "parts"::jsonb = '[]'::jsonb and "sender_ref" is not null
          and "message_kind" is not null and "source_run_id" is not null
          and "write_chain_id" is not null
          and "message_kind" in ('written', 'relay', 'failure')
          and ("message_kind" = 'failure') = ("message_body" is null)
          and ("message_kind" = 'written') = ("answers_delivery_id" is null)
          and ("message_kind" = 'written') = ("write_back" is not null)
          and ("message_kind" = 'relay') = ("reply_seq" is not null)
          and ("message_kind" = 'failure') = ("ended_run_status" is not null)
          and ("reply_seq" is null or "reply_seq" > 0)
          and ("ended_run_status" is null or "ended_run_status" in ('failed', 'expired'))
        else "mode" <> 'chat' and "message_kind" is null
          and "message_title" is null and "message_body" is null and "source_run_id" is null
          and "answers_delivery_id" is null and "write_back" is null and "reply_seq" is null
          and "ended_run_status" is null end);