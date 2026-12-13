import { Migration } from "@mikro-orm/migrations";

export class Migration20261213200000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_audit_event_listing_id_action"
        ON "audit_event" ("listing_id", "action")
        WHERE "deleted_at" IS NULL;
    `);
  }

  override async down(): Promise<void> {
    this.addSql('DROP INDEX IF EXISTS "IDX_audit_event_listing_id_action";');
  }
}
