import { Migration } from "@mikro-orm/migrations";

export class Migration20261214200000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_id" text NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_storage_key" text NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_mime_type" text NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_width" integer NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_height" integer NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_size_bytes" integer NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_moderation_status" text NULL CHECK ("photo_moderation_status" IS NULL OR "photo_moderation_status" IN ('ok', 'flagged', 'hard', 'unavailable'));`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_moderation_advisory" text NULL;`,
    );
    this.addSql(
      `ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "photo_updated_at" timestamptz NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_updated_at";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_moderation_advisory";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_moderation_status";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_size_bytes";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_height";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_width";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_mime_type";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_storage_key";',
    );
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "photo_id";',
    );
  }
}
