CREATE TABLE "channel_state" (
	"key" text PRIMARY KEY NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "audio" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "origin" jsonb;