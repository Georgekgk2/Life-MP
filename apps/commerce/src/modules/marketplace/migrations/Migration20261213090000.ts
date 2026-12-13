import { Migration } from "@mikro-orm/migrations";

export class Migration20261213090000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      'ALTER TABLE "catalog_listing" ADD COLUMN IF NOT EXISTS "approved_snapshot" jsonb NULL;',
    );
    this.addSql(`
      UPDATE "catalog_listing" AS listing
      SET "approved_snapshot" = jsonb_build_object(
        'title', listing."title",
        'description', listing."description",
        'listing_type', listing."listing_type",
        'category_slug', listing."category_slug",
        'service_format', listing."service_format",
        'service_formats', listing."service_formats",
        'service_participation', listing."service_participation",
        'min_participants', listing."min_participants",
        'max_participants', listing."max_participants",
        'price_unit', listing."price_unit",
        'duration', listing."duration",
        'price_uah', listing."price_uah",
        'price_variants', listing."price_variants",
        'published_at', listing."published_at",
        'media', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', media."id",
            'storage_key', media."storage_key",
            'mime_type', media."mime_type",
            'width', media."width",
            'height', media."height",
            'size_bytes', media."size_bytes",
            'position', media."position",
            'created_at', media."created_at"
          ) ORDER BY media."position", media."id")
          FROM "listing_media" AS media
          WHERE media."listing_id" = listing."id"
            AND media."deleted_at" IS NULL
        ), '[]'::jsonb)
      )
      WHERE listing."state" = 'approved'
        AND listing."deleted_at" IS NULL
        AND listing."approved_snapshot" IS NULL;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(
      'ALTER TABLE "catalog_listing" DROP COLUMN IF EXISTS "approved_snapshot";',
    );
  }
}
