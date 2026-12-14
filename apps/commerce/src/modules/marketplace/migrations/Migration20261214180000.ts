import { Migration } from "@mikro-orm/migrations";

export class Migration20261214180000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "vendor_ai_insight_runs" (
        "id" text PRIMARY KEY,
        "vendor_id" text NOT NULL,
        "day_utc" date NOT NULL,
        "metrics" jsonb NULL,
        "fingerprint" text NULL,
        "advice" jsonb NULL,
        "model" text NULL,
        "generation_count" integer NOT NULL DEFAULT 0 CHECK ("generation_count" >= 0),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        UNIQUE ("vendor_id", "day_utc")
      );
    `);
    this.addSql(`
      CREATE INDEX IF NOT EXISTS "IDX_vendor_ai_insight_runs_vendor_day"
        ON "vendor_ai_insight_runs" ("vendor_id", "day_utc" DESC);
    `);
  }

  override async down(): Promise<void> {
    this.addSql('DROP TABLE IF EXISTS "vendor_ai_insight_runs";');
  }
}
