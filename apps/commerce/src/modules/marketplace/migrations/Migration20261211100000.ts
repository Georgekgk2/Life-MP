import { Migration } from "@mikro-orm/migrations";

/**
 * Photos of artisan catalog listings. Bytes live in private object storage;
 * this table only keeps the storage key and the sanitized image dimensions.
 *
 * The partial unique index is the database backstop for the per-listing photo
 * order when several uploads race each other.
 */
export class Migration20261211100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "listing_media" (
        "id" text NOT NULL,
        "listing_id" text NOT NULL,
        "vendor_id" text NOT NULL,
        "storage_key" text NOT NULL,
        "mime_type" text NOT NULL,
        "width" integer NOT NULL,
        "height" integer NOT NULL,
        "size_bytes" integer NOT NULL,
        "position" integer NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz NULL,
        CONSTRAINT "PK_listing_media_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_listing_media_listing_id" FOREIGN KEY ("listing_id") REFERENCES "catalog_listing" ("id") ON DELETE CASCADE,
        CONSTRAINT "FK_listing_media_vendor_id" FOREIGN KEY ("vendor_id") REFERENCES "vendor" ("id") ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS "IDX_listing_media_listing_id"
        ON "listing_media" ("listing_id");

      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_listing_media_active_listing_position"
        ON "listing_media" ("listing_id", "position")
        WHERE "deleted_at" IS NULL;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      DROP TABLE IF EXISTS "listing_media";
    `);
  }
}
