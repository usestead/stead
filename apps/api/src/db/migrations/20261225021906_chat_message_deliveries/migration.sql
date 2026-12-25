ALTER TABLE "chat_deliveries" ADD COLUMN "message_kind" text;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "message_title" text;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "message_body" text;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "source_run_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD CONSTRAINT "chat_deliveries_chat_message" CHECK (case when "producer" = 'chat' then "mode" = 'chat'
          and "parts"::jsonb = '[]'::jsonb and "sender_ref" is not null
          and "message_kind" is not null and "source_run_id" is not null
          and "write_chain_id" is not null
          and ("message_kind" <> 'written' or "message_body" is not null)
        else "mode" <> 'chat' and "message_kind" is null
          and "message_title" is null and "message_body" is null and "source_run_id" is null end);