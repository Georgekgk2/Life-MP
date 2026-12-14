import { Migration } from "@mikro-orm/migrations";

export class Migration20261214140000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "listing_inquiry" (
        "id" text NOT NULL,
        "listing_id" text NOT NULL,
        "vendor_id" text NOT NULL,
        "buyer_name" text NOT NULL,
        "buyer_contact_channel" text NOT NULL CHECK ("buyer_contact_channel" IN ('email', 'phone', 'telegram', 'viber', 'whatsapp', 'messenger')),
        "buyer_contact_value" text NOT NULL,
        "quote_variant_index" integer NULL,
        "quote_label" text NULL,
        "quote_price_uah" integer NULL,
        "buyer_token_hash" text NOT NULL,
        "buyer_token_expires_at" timestamptz NOT NULL,
        "status" text NOT NULL DEFAULT 'new' CHECK ("status" IN ('new', 'in_progress', 'completed', 'archived')),
        "completed_at" timestamptz NULL,
        "last_message_at" timestamptz NOT NULL DEFAULT now(),
        "vendor_last_read_at" timestamptz NULL,
        "buyer_last_read_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz NULL,
        CONSTRAINT "PK_listing_inquiry_id" PRIMARY KEY ("id")
      );
    `);
    this.addSql(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_listing_inquiry_buyer_token_hash"
        ON "listing_inquiry" ("buyer_token_hash");
    `);
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_listing_inquiry_vendor_last_message_at"
        ON "listing_inquiry" ("vendor_id", "last_message_at" DESC);
    `);
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_listing_inquiry_listing_id"
        ON "listing_inquiry" ("listing_id");
    `);
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "inquiry_message" (
        "id" text NOT NULL,
        "inquiry_id" text NOT NULL,
        "sender" text NOT NULL CHECK ("sender" IN ('buyer', 'vendor')),
        "body" text NOT NULL CHECK (char_length("body") BETWEEN 1 AND 2000),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz NULL,
        CONSTRAINT "PK_inquiry_message_id" PRIMARY KEY ("id")
      );
    `);
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_inquiry_message_inquiry_created_at"
        ON "inquiry_message" ("inquiry_id", "created_at");
    `);
  }

  override async down(): Promise<void> {
    this.addSql('DROP TABLE IF EXISTS "inquiry_message";');
    this.addSql('DROP TABLE IF EXISTS "listing_inquiry";');
  }
}
