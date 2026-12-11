ALTER TABLE "bots" ADD COLUMN "chat_started_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "bots" ADD COLUMN "chat_grants" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "bots" SET "chat_started_at" = "created_at"; -- keep existing threads visible
