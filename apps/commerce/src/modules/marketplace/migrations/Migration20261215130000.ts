import { Migration } from "@mikro-orm/migrations";

/**
 * Seeds the contained synthetic publishable API key
 * (`SYNTHETIC_PUBLISHABLE_KEY` in `src/api/middlewares.ts`).
 *
 * Medusa core registers `ensurePublishableApiKeyMiddleware` on `/store`
 * before any custom middleware and rejects requests whose
 * `x-publishable-api-key` header is missing or does not match an unrevoked
 * publishable `api_key` row. Production deliberately runs the storefront
 * without a real publishable key in env, so the native customer routes
 * (`POST /store/customers`, `GET /store/customers/me*`) failed with 400
 * before reaching their handlers. This row makes the synthetic token a
 * DB-valid publishable key with no sales-channel links: passing the core
 * gate grants nothing by itself (customer JWT checks still apply, and the
 * `/store/*` middleware still 404s every non-allowlisted route).
 *
 * Publishable keys are stored in plain text by Medusa by design
 * (`salt` is empty; `redacted` is `pk_syn***log` for this token).
 * The insert is idempotent and a no-op when the core `api_key` table does
 * not exist yet (fresh databases get the core table from the api-key
 * module's own migrations; `createDefaultsWorkflow` remains the fallback
 * publishable-key creator there).
 */
export class Migration20261215130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      INSERT INTO "api_key" (
        "id", "token", "salt", "redacted", "title", "type", "created_by",
        "created_at", "updated_at"
      )
      SELECT
        'apk_synthetic_catalog',
        'pk_synthetic_catalog',
        '',
        'pk_syn***log',
        'Synthetic Catalog Key (contained)',
        'publishable',
        'system',
        now(),
        now()
      WHERE to_regclass('public.api_key') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "api_key"
          WHERE "token" = 'pk_synthetic_catalog'
             OR "id" = 'apk_synthetic_catalog'
        );
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      DELETE FROM "api_key"
      WHERE to_regclass('public.api_key') IS NOT NULL
        AND "token" = 'pk_synthetic_catalog'
        AND "id" = 'apk_synthetic_catalog';
    `);
  }
}
