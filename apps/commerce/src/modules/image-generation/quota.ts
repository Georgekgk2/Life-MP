import { Pool } from "pg";

/**
 * Postgres schema (created by Wave 2 migration
 * `Migration20261214100000.ts` in the marketplace module):
 *
 * ```sql
 * CREATE TABLE IF NOT EXISTS "image_generation_daily_usage" (
 *   "day_utc" date NOT NULL,
 *   "scope_key" text NOT NULL,
 *   "used_count" integer NOT NULL DEFAULT 0 CHECK ("used_count" >= 0),
 *   "exhausted_3036" boolean NOT NULL DEFAULT false,
 *   "updated_at" timestamptz NOT NULL DEFAULT now(),
 *   PRIMARY KEY ("day_utc", "scope_key")
 * );
 *
 * CREATE TABLE IF NOT EXISTS "image_generation_rr_cursor" (
 *   "id" smallint PRIMARY KEY CHECK ("id" = 1),
 *   "next_index" bigint NOT NULL DEFAULT 0 CHECK ("next_index" >= 0),
 *   "updated_at" timestamptz NOT NULL DEFAULT now()
 * );
 * ```
 *
 * `scope_key` conventions:
 * - `"global"` — global daily image-generation counter.
 * - `"vendor:<vendorId>"` — per-vendor daily counter.
 * - `"slot:<slot>"` — per-Cloudflare-account-slot daily counter plus the
 *   `exhausted_3036` flag (set when Cloudflare reports error 3036, the
 *   daily 10,000 Neurons limit, for that account on that UTC day).
 */

export interface ImageGenerationQuotaStore {
  reserveGeneration(input: {
    vendorId: string;
    globalDailyLimit: number;
    vendorDailyLimit: number;
  }): Promise<
    | { ok: true; dayUtc: string; remainingVendorDaily: number }
    | { ok: false; reason: "global_limit" | "vendor_limit" }
  >;
  pickAccountOrder(
    slots: string[],
  ): Promise<{ dayUtc: string; orderedSlots: string[] }>;
  recordSlotUsage(
    dayUtc: string,
    slot: string,
    exhausted3036: boolean,
  ): Promise<void>;
  refundReservation(dayUtc: string, vendorId: string): Promise<void>;
}

let sharedPool: Pool | null = null;

function utcDayUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function rotateSlots(slots: string[], startIndex: number): string[] {
  if (slots.length === 0) return [];
  const start = ((startIndex % slots.length) + slots.length) % slots.length;
  return [...slots.slice(start), ...slots.slice(0, start)];
}

// ---------------------------------------------------------------------------
// In-memory store (unit tests, no database)
// ---------------------------------------------------------------------------

type InMemoryUsage = {
  usedCount: number;
  exhausted3036: boolean;
};

export function createInMemoryImageGenerationQuotaStore(
  now: () => Date = () => new Date(),
): ImageGenerationQuotaStore {
  const usage = new Map<string, InMemoryUsage>();
  let rrCursor = 0;

  function key(dayUtc: string, scopeKey: string): string {
    return `${dayUtc}|${scopeKey}`;
  }

  function row(dayUtc: string, scopeKey: string): InMemoryUsage {
    const existing = usage.get(key(dayUtc, scopeKey));
    if (existing) return existing;
    const created: InMemoryUsage = { usedCount: 0, exhausted3036: false };
    usage.set(key(dayUtc, scopeKey), created);
    return created;
  }

  return {
    async reserveGeneration(input) {
      const dayUtc = utcDayUtc(now());
      const globalRow = row(dayUtc, "global");
      if (globalRow.usedCount >= input.globalDailyLimit) {
        return { ok: false, reason: "global_limit" };
      }
      const vendorRow = row(dayUtc, `vendor:${input.vendorId}`);
      if (vendorRow.usedCount >= input.vendorDailyLimit) {
        return { ok: false, reason: "vendor_limit" };
      }
      globalRow.usedCount += 1;
      vendorRow.usedCount += 1;
      return {
        ok: true,
        dayUtc,
        remainingVendorDaily: input.vendorDailyLimit - vendorRow.usedCount,
      };
    },

    async pickAccountOrder(slots) {
      const dayUtc = utcDayUtc(now());
      if (slots.length === 0) return { dayUtc, orderedSlots: [] };
      const startIndex = rrCursor;
      rrCursor += 1;
      const orderedSlots = rotateSlots(slots, startIndex).filter(
        (slot) => !row(dayUtc, `slot:${slot}`).exhausted3036,
      );
      return { dayUtc, orderedSlots };
    },

    async recordSlotUsage(dayUtc, slot, exhausted3036) {
      const slotRow = row(dayUtc, `slot:${slot}`);
      slotRow.usedCount += 1;
      slotRow.exhausted3036 = slotRow.exhausted3036 || exhausted3036;
    },

    async refundReservation(dayUtc, vendorId) {
      const globalRow = usage.get(key(dayUtc, "global"));
      if (globalRow) {
        globalRow.usedCount = Math.max(0, globalRow.usedCount - 1);
      }
      const vendorRow = usage.get(key(dayUtc, `vendor:${vendorId}`));
      if (vendorRow) {
        vendorRow.usedCount = Math.max(0, vendorRow.usedCount - 1);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Postgres store
// ---------------------------------------------------------------------------

function resolveSharedPool(): Pool | null {
  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) return null;
  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 2_000,
      application_name: "life-image-gen-quota",
      allowExitOnIdle: true,
    });
    sharedPool.on("error", () => undefined);
  }
  return sharedPool;
}

export function createPgImageGenerationQuotaStore(
  pool?: Pool,
): ImageGenerationQuotaStore {
  function requirePool(): Pool {
    const resolved = pool ?? resolveSharedPool();
    if (!resolved) {
      throw new Error("image_generation_quota_unavailable");
    }
    return resolved;
  }

  return {
    async reserveGeneration(input) {
      const db = requirePool();
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const dayResult = await client.query<{ day_utc: string }>(
          `SELECT (NOW() AT TIME ZONE 'UTC')::date::text AS "day_utc"`,
        );
        const dayUtc = dayResult.rows[0]?.day_utc ?? utcDayUtc(new Date());

        await client.query(
          `INSERT INTO "image_generation_daily_usage" ("day_utc", "scope_key")
           VALUES ($1::date, 'global')
           ON CONFLICT ("day_utc", "scope_key") DO NOTHING`,
          [dayUtc],
        );
        await client.query(
          `INSERT INTO "image_generation_daily_usage" ("day_utc", "scope_key")
           VALUES ($1::date, 'vendor:' || $2)
           ON CONFLICT ("day_utc", "scope_key") DO NOTHING`,
          [dayUtc, input.vendorId],
        );

        const globalResult = await client.query<{ used_count: number }>(
          `UPDATE "image_generation_daily_usage"
           SET "used_count" = "used_count" + 1, "updated_at" = now()
           WHERE "day_utc" = $1::date AND "scope_key" = 'global'
             AND "used_count" < $2
           RETURNING "used_count"`,
          [dayUtc, input.globalDailyLimit],
        );
        if (!globalResult.rows[0]) {
          await client.query("ROLLBACK");
          return { ok: false as const, reason: "global_limit" as const };
        }

        const vendorResult = await client.query<{ used_count: number }>(
          `UPDATE "image_generation_daily_usage"
           SET "used_count" = "used_count" + 1, "updated_at" = now()
           WHERE "day_utc" = $1::date AND "scope_key" = 'vendor:' || $2
             AND "used_count" < $3
           RETURNING "used_count"`,
          [dayUtc, input.vendorId, input.vendorDailyLimit],
        );
        const vendorUsed = vendorResult.rows[0]?.used_count;
        if (vendorUsed === undefined) {
          await client.query("ROLLBACK");
          return { ok: false as const, reason: "vendor_limit" as const };
        }

        await client.query("COMMIT");
        return {
          ok: true as const,
          dayUtc,
          remainingVendorDaily: input.vendorDailyLimit - vendorUsed,
        };
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // The connection is released below regardless of rollback outcome.
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async pickAccountOrder(slots) {
      const db = requirePool();
      const dayResult = await db.query<{ day_utc: string }>(
        `SELECT (NOW() AT TIME ZONE 'UTC')::date::text AS "day_utc"`,
      );
      const dayUtc = dayResult.rows[0]?.day_utc ?? utcDayUtc(new Date());
      if (slots.length === 0) return { dayUtc, orderedSlots: [] };

      const cursorResult = await db.query<{ start_index: string }>(
        `INSERT INTO "image_generation_rr_cursor" ("id", "next_index")
         VALUES (1, 1)
         ON CONFLICT ("id") DO UPDATE
         SET "next_index" = "image_generation_rr_cursor"."next_index" + 1,
             "updated_at" = now()
         RETURNING "next_index" - 1 AS "start_index"`,
      );
      const startIndex = Number(cursorResult.rows[0]?.start_index ?? 0);

      const exhaustedResult = await db.query<{ scope_key: string }>(
        `SELECT "scope_key"
         FROM "image_generation_daily_usage"
         WHERE "day_utc" = $1::date
           AND "exhausted_3036" = true
           AND "scope_key" = ANY($2::text[])`,
        [dayUtc, slots.map((slot) => `slot:${slot}`)],
      );
      const exhaustedSlots = new Set(
        exhaustedResult.rows.map((row) =>
          row.scope_key.startsWith("slot:")
            ? row.scope_key.slice("slot:".length)
            : row.scope_key,
        ),
      );

      const orderedSlots = rotateSlots(slots, startIndex).filter(
        (slot) => !exhaustedSlots.has(slot),
      );
      return { dayUtc, orderedSlots };
    },

    async recordSlotUsage(dayUtc, slot, exhausted3036) {
      const db = requirePool();
      await db.query(
        `INSERT INTO "image_generation_daily_usage"
           ("day_utc", "scope_key", "used_count", "exhausted_3036")
         VALUES ($1::date, 'slot:' || $2, 1, $3)
         ON CONFLICT ("day_utc", "scope_key") DO UPDATE
         SET "used_count" = "image_generation_daily_usage"."used_count" + 1,
             "exhausted_3036" =
               "image_generation_daily_usage"."exhausted_3036"
               OR EXCLUDED."exhausted_3036",
             "updated_at" = now()`,
        [dayUtc, slot, exhausted3036],
      );
    },

    async refundReservation(dayUtc, vendorId) {
      const db = requirePool();
      await db.query(
        `UPDATE "image_generation_daily_usage"
         SET "used_count" = GREATEST(0, "used_count" - 1),
             "updated_at" = now()
         WHERE "day_utc" = $1::date
           AND ("scope_key" = 'global' OR "scope_key" = 'vendor:' || $2)`,
        [dayUtc, vendorId],
      );
    },
  };
}
