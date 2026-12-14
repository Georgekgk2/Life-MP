import { Migration } from "@mikro-orm/migrations";

export class Migration20261214160000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "listing_review" (
        "id" text NOT NULL,
        "listing_id" text NOT NULL,
        "vendor_id" text NOT NULL,
        "inquiry_id" text NOT NULL,
        "rating" integer NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
        "body" text NOT NULL CHECK (char_length("body") BETWEEN 3 AND 1000),
        "author_display_name" text NOT NULL,
        "moderation_status" text NOT NULL DEFAULT 'pending' CHECK ("moderation_status" IN ('pending', 'approved', 'hidden')),
        "moderation_reason" text NULL,
        "compliance_flags" jsonb NULL,
        "published_at" timestamptz NULL,
        "moderated_by" text NULL,
        "moderated_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz NULL,
        CONSTRAINT "PK_listing_review_id" PRIMARY KEY ("id")
      );
    `);
    this.addSql(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_listing_review_active_inquiry_id"
        ON "listing_review" ("inquiry_id") WHERE "deleted_at" IS NULL;
    `);
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_listing_review_listing_status_published_at"
        ON "listing_review" ("listing_id", "moderation_status", "published_at" DESC);
    `);
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_listing_review_vendor_status"
        ON "listing_review" ("vendor_id", "moderation_status");
    `);
  }

  override async down(): Promise<void> {
    this.addSql('DROP TABLE IF EXISTS "listing_review";');
  }
}
