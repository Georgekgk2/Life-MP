import { Migration } from "@mikro-orm/migrations";

export class Migration20261211180000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      ALTER TABLE "catalog_listing"
        ADD COLUMN IF NOT EXISTS "price_variants" jsonb NULL,
        ADD COLUMN IF NOT EXISTS "service_formats" jsonb NULL,
        ADD COLUMN IF NOT EXISTS "service_participation" jsonb NULL,
        ADD COLUMN IF NOT EXISTS "min_participants" integer NULL,
        ADD COLUMN IF NOT EXISTS "max_participants" integer NULL,
        ADD COLUMN IF NOT EXISTS "price_unit" text NULL;

      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CK_catalog_listing_price_unit'
            AND conrelid = 'catalog_listing'::regclass
        ) THEN
          ALTER TABLE "catalog_listing"
            ADD CONSTRAINT "CK_catalog_listing_price_unit"
            CHECK ("price_unit" IS NULL OR "price_unit" IN ('per_person', 'per_session'));
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CK_catalog_listing_participants_range'
            AND conrelid = 'catalog_listing'::regclass
        ) THEN
          ALTER TABLE "catalog_listing"
            ADD CONSTRAINT "CK_catalog_listing_participants_range"
            CHECK (
              ("min_participants" IS NULL OR "min_participants" >= 1)
              AND ("max_participants" IS NULL OR "max_participants" >= 1)
              AND ("min_participants" IS NULL OR "max_participants" IS NULL OR "max_participants" >= "min_participants")
            );
        END IF;
      END $$;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      ALTER TABLE "catalog_listing"
        DROP CONSTRAINT IF EXISTS "CK_catalog_listing_participants_range",
        DROP CONSTRAINT IF EXISTS "CK_catalog_listing_price_unit",
        DROP COLUMN IF EXISTS "price_unit",
        DROP COLUMN IF EXISTS "max_participants",
        DROP COLUMN IF EXISTS "min_participants",
        DROP COLUMN IF EXISTS "service_participation",
        DROP COLUMN IF EXISTS "service_formats",
        DROP COLUMN IF EXISTS "price_variants";
    `);
  }
}
