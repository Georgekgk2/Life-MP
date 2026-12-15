import { Migration } from "@mikro-orm/migrations";

export class Migration20261215120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `ALTER TABLE "listing_inquiry" ADD COLUMN IF NOT EXISTS "customer_id" text NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_listing_inquiry_customer_last_message_at" ON "listing_inquiry" ("customer_id", "last_message_at" DESC) WHERE "deleted_at" IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `DROP INDEX IF EXISTS "IDX_listing_inquiry_customer_last_message_at";`,
    );
    this.addSql(
      `ALTER TABLE "listing_inquiry" DROP COLUMN IF EXISTS "customer_id";`,
    );
  }
}
