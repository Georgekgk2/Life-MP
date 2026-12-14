import { Migration } from "@mikro-orm/migrations";

export class Migration20261214100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `ALTER TABLE "listing_media" ADD COLUMN IF NOT EXISTS "source" text NOT NULL DEFAULT 'upload' CHECK ("source" IN ('upload', 'generated'));`,
    );
    this.addSql(
      `ALTER TABLE "listing_media" ADD COLUMN IF NOT EXISTS "generation_model" text NULL;`,
    );
    this.addSql(
      `ALTER TABLE "listing_media" ADD COLUMN IF NOT EXISTS "moderation_status" text NOT NULL DEFAULT 'ok' CHECK ("moderation_status" IN ('ok', 'flagged', 'hard', 'unavailable'));`,
    );
    this.addSql(
      `ALTER TABLE "listing_media" ADD COLUMN IF NOT EXISTS "moderation_categories" jsonb NULL;`,
    );
    this.addSql(
      `ALTER TABLE "listing_media" ADD COLUMN IF NOT EXISTS "moderation_advisory" text NULL;`,
    );
    this.addSql(
      `ALTER TABLE "listing_media" ADD COLUMN IF NOT EXISTS "moderated_at" timestamptz NULL;`,
    );
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "image_generation_daily_usage" (
        "day_utc" date NOT NULL,
        "scope_key" text NOT NULL,
        "used_count" integer NOT NULL DEFAULT 0 CHECK ("used_count" >= 0),
        "exhausted_3036" boolean NOT NULL DEFAULT false,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("day_utc", "scope_key")
      );
    `);
    this.addSql(`
      CREATE TABLE IF NOT EXISTS "image_generation_rr_cursor" (
        "id" smallint PRIMARY KEY CHECK ("id" = 1),
        "next_index" bigint NOT NULL DEFAULT 0 CHECK ("next_index" >= 0),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  override async down(): Promise<void> {
    this.addSql('DROP TABLE IF EXISTS "image_generation_rr_cursor";');
    this.addSql('DROP TABLE IF EXISTS "image_generation_daily_usage";');
    this.addSql(
      'ALTER TABLE "listing_media" DROP COLUMN IF EXISTS "moderated_at";',
    );
    this.addSql(
      'ALTER TABLE "listing_media" DROP COLUMN IF EXISTS "moderation_advisory";',
    );
    this.addSql(
      'ALTER TABLE "listing_media" DROP COLUMN IF EXISTS "moderation_categories";',
    );
    this.addSql(
      'ALTER TABLE "listing_media" DROP COLUMN IF EXISTS "moderation_status";',
    );
    this.addSql(
      'ALTER TABLE "listing_media" DROP COLUMN IF EXISTS "generation_model";',
    );
    this.addSql('ALTER TABLE "listing_media" DROP COLUMN IF EXISTS "source";');
  }
}
