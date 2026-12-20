import { Migration } from "@mikro-orm/migrations";

export class Migration20261220100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `ALTER TABLE "listing_inquiry" ADD COLUMN IF NOT EXISTS "archived_at" timestamptz NULL;`,
    );
    this.addSql(
      `UPDATE "listing_inquiry" SET "archived_at" = "updated_at" WHERE "status" = 'archived' AND "archived_at" IS NULL;`,
    );
    this.addSql(
      `ALTER TABLE "listing_inquiry" ADD COLUMN IF NOT EXISTS "retention_anonymized_at" timestamptz NULL;`,
    );
    this.addSql(
      `ALTER TABLE "artisan_application" ADD COLUMN IF NOT EXISTS "privacy_deletion_requested_at" timestamptz NULL;`,
    );
    this.addSql(
      `ALTER TABLE "artisan_application" ADD COLUMN IF NOT EXISTS "privacy_anonymized_at" timestamptz NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_listing_inquiry_archived_retention" ON "listing_inquiry" ("archived_at") WHERE "status" = 'archived' AND "deleted_at" IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `DROP INDEX IF EXISTS "IDX_listing_inquiry_archived_retention";`,
    );
    this.addSql(
      `ALTER TABLE "artisan_application" DROP COLUMN IF EXISTS "privacy_anonymized_at";`,
    );
    this.addSql(
      `ALTER TABLE "artisan_application" DROP COLUMN IF EXISTS "privacy_deletion_requested_at";`,
    );
    this.addSql(
      `ALTER TABLE "listing_inquiry" DROP COLUMN IF EXISTS "archived_at";`,
    );
    this.addSql(
      `ALTER TABLE "listing_inquiry" DROP COLUMN IF EXISTS "retention_anonymized_at";`,
    );
  }
}
