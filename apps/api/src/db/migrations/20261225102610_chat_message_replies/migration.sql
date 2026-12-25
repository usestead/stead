ALTER TABLE "chat_deliveries" ADD COLUMN "answers_delivery_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "reply_seq" bigint;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "ended_run_status" text;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_deliveries_answer_unique" ON "chat_deliveries" ("owner_user_id","answers_delivery_id","message_kind") WHERE "answers_delivery_id" is not null;--> statement-breakpoint
ALTER TABLE "chat_deliveries" DROP CONSTRAINT "chat_deliveries_chat_message", ADD CONSTRAINT "chat_deliveries_chat_message" CHECK (case when "producer" = 'chat' then "mode" = 'chat'
          and "parts"::jsonb = '[]'::jsonb and "sender_ref" is not null
          and "message_kind" is not null and "source_run_id" is not null
          and "write_chain_id" is not null
          and "message_kind" in ('written', 'relay', 'failure')
          and ("message_kind" = 'failure') = ("message_body" is null)
          and ("message_kind" = 'written') = ("answers_delivery_id" is null)
          and ("message_kind" = 'relay') = ("reply_seq" is not null)
          and ("message_kind" = 'failure') = ("ended_run_status" is not null)
          and ("reply_seq" is null or "reply_seq" > 0)
          and ("ended_run_status" is null or "ended_run_status" in ('failed', 'expired'))
        else "mode" <> 'chat' and "message_kind" is null
          and "message_title" is null and "message_body" is null and "source_run_id" is null
          and "answers_delivery_id" is null and "reply_seq" is null
          and "ended_run_status" is null end);