ALTER TABLE "chat_deliveries" ADD COLUMN "message_kind" text;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "message_title" text;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "message_body" text;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD COLUMN "source_run_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_deliveries" ADD CONSTRAINT "chat_deliveries_chat_message" CHECK (("producer" = 'chat') = ("mode" = 'chat')
        and ("producer" <> 'chat' or ("sender_ref" is not null
          and "message_kind" is not null and "source_run_id" is not null
          and "write_chain_id" is not null))
        and ("message_kind" is distinct from 'written' or "message_body" is not null));