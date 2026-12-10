import { Migration } from "@mikro-orm/migrations";

export class Migration20261210120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      ALTER TABLE "catalog_listing"
        ADD COLUMN IF NOT EXISTS "listing_type" text NOT NULL DEFAULT 'product',
        ADD COLUMN IF NOT EXISTS "category_slug" text NULL,
        ADD COLUMN IF NOT EXISTS "service_format" text NULL,
        ADD COLUMN IF NOT EXISTS "duration" text NULL;

      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CK_catalog_listing_type'
            AND conrelid = 'catalog_listing'::regclass
        ) THEN
          ALTER TABLE "catalog_listing"
            ADD CONSTRAINT "CK_catalog_listing_type"
            CHECK ("listing_type" IN ('product', 'service'));
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CK_catalog_listing_service_format'
            AND conrelid = 'catalog_listing'::regclass
        ) THEN
          ALTER TABLE "catalog_listing"
            ADD CONSTRAINT "CK_catalog_listing_service_format"
            CHECK ("service_format" IS NULL OR "service_format" IN ('offline_studio', 'online', 'on_site'));
        END IF;
      END $$;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      ALTER TABLE "catalog_listing"
        DROP CONSTRAINT IF EXISTS "CK_catalog_listing_service_format",
        DROP CONSTRAINT IF EXISTS "CK_catalog_listing_type",
        DROP COLUMN IF EXISTS "duration",
        DROP COLUMN IF EXISTS "service_format",
        DROP COLUMN IF EXISTS "category_slug",
        DROP COLUMN IF EXISTS "listing_type";
    `);
  }
}
