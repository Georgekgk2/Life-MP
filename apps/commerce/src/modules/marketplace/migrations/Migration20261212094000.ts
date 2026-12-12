import { Migration } from "@mikro-orm/migrations";

export class Migration20261212094000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      'ALTER TABLE "vendor_profile" ADD COLUMN IF NOT EXISTS "public_contacts" jsonb NULL;',
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      'ALTER TABLE "vendor_profile" DROP COLUMN IF EXISTS "public_contacts";',
    );
  }
}
