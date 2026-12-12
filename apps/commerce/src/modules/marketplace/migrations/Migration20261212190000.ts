import { Migration } from "@mikro-orm/migrations";

export class Migration20261212190000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "openai_daily_usage" (
        "day_utc" date PRIMARY KEY,
        "used_tokens" bigint NOT NULL DEFAULT 0 CHECK ("used_tokens" >= 0),
        "reserved_tokens" bigint NOT NULL DEFAULT 0 CHECK ("reserved_tokens" >= 0)
      );
    `);
  }

  override async down(): Promise<void> {
    this.addSql('DROP TABLE IF EXISTS "openai_daily_usage";');
  }
}
