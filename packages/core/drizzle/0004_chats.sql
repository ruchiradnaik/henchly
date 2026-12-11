CREATE TABLE "chats" (
	"id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bots" ADD COLUMN "current_chat_id" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "chat_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "chat_id" text;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chats_bot_idx" ON "chats" USING btree ("bot_id","updated_at");--> statement-breakpoint
-- Backfill: messages from before the last "New chat" become one past chat; the rest are the current chat.
INSERT INTO "chats" ("id", "bot_id", "created_at", "updated_at")
  SELECT 'c_old_' || b."id", b."id", b."created_at", b."chat_started_at" FROM "bots" b
  WHERE EXISTS (SELECT 1 FROM "items" i WHERE i."bot_id" = b."id" AND i."created_at" < b."chat_started_at");--> statement-breakpoint
INSERT INTO "chats" ("id", "bot_id", "created_at", "updated_at")
  SELECT 'c_' || b."id", b."id", b."chat_started_at", now() FROM "bots" b;--> statement-breakpoint
UPDATE "items" i SET "chat_id" = CASE WHEN i."created_at" < b."chat_started_at" THEN 'c_old_' || b."id" ELSE 'c_' || b."id" END
  FROM "bots" b WHERE b."id" = i."bot_id";--> statement-breakpoint
UPDATE "runs" r SET "chat_id" = CASE WHEN r."created_at" < b."chat_started_at" THEN 'c_old_' || b."id" ELSE 'c_' || b."id" END
  FROM "bots" b WHERE b."id" = r."bot_id";--> statement-breakpoint
UPDATE "bots" SET "current_chat_id" = 'c_' || "id";--> statement-breakpoint
UPDATE "chats" c SET "title" = COALESCE((SELECT left(i."data"->>'text', 80) FROM "items" i WHERE i."chat_id" = c."id" AND i."kind" = 'user' ORDER BY i."created_at" LIMIT 1), '');
