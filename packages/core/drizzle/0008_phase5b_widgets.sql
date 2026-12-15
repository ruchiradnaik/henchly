CREATE TABLE "widgets" (
	"bot_id" text NOT NULL,
	"title" text NOT NULL,
	"value" text DEFAULT '' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "widgets_bot_id_title_pk" PRIMARY KEY("bot_id","title")
);
--> statement-breakpoint
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;