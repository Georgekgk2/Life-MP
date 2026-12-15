import { Client } from "pg";

const EXPECTED_TABLES = [
  "vendor",
  "vendor_member",
  "vendor_profile",
  "catalog_listing",
  "listing_media",
  "moderation_decision",
  "audit_event",
  "parent_order",
  "vendor_child_order",
  "order_line",
  "shipment",
  "tracking_event",
  "product_review",
  "review_moderation_decision",
] as const;

const EXPECTED_CONSTRAINTS = [
  "CK_parent_order_mode",
  "CK_product_review_mode",
  "CK_catalog_listing_type",
  "CK_catalog_listing_service_format",
  "CK_catalog_listing_price_unit",
  "CK_catalog_listing_participants_range",
  "FK_listing_media_listing_id",
  "FK_listing_media_vendor_id",
  "FK_order_line_child_order_id",
  "FK_order_line_parent_order_id",
  "FK_order_line_vendor_id",
  "FK_product_review_child_order_id",
  "FK_product_review_order_line_id",
  "FK_product_review_parent_order_id",
  "FK_product_review_vendor_id",
  "UQ_product_review_order_line_id",
] as const;

const LISTING_DETAIL_COLUMNS = {
  approved_snapshot: "jsonb",
  price_variants: "jsonb",
  service_formats: "jsonb",
  service_participation: "jsonb",
  min_participants: "integer",
  max_participants: "integer",
  price_unit: "text",
};

const EXPECTED_INDEXES = [
  "IDX_listing_inquiry_customer_last_message_at",
  "IDX_listing_media_listing_id",
  "UQ_listing_media_active_listing_position",
  "UQ_parent_order_order_number",
  "UQ_review_moderation_decision_review_id",
  "UQ_vendor_member_active_auth_identity_id",
] as const;

describe("Migration contract (catalog-provider-core)", () => {
  const dbUrl = process.env["DATABASE_URL"] || "";

  beforeAll(() => {
    if (
      !dbUrl.endsWith("/life_medusa_migration_test") &&
      !dbUrl.includes("life_medusa_migration_test")
    ) {
      throw new Error(
        `[test:migrations] Refusing to run migration test on database URL '${dbUrl}'. Expected database 'life_medusa_migration_test'.`,
      );
    }
  });

  it("uses the isolated migration database role", async () => {
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      const res = await client.query(
        "SELECT current_database(), current_user;",
      );
      const row = res.rows[0];
      expect(row.current_database).toBe("life_medusa_migration_test");
      expect(row.current_user).toBe("life_medusa_migration_test");
    } finally {
      await client.end();
    }
  });

  it("contains the complete marketplace order, shipment, and review schema", async () => {
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      const tables = await client.query<{ table_name: string }>(
        `
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = ANY($1::text[])
        ORDER BY table_name;
      `,
        [EXPECTED_TABLES],
      );

      expect(tables.rows.map((row) => row.table_name)).toEqual(
        [...EXPECTED_TABLES].sort(),
      );

      const customerIdColumn = await client.query(
        `SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'listing_inquiry' AND column_name = 'customer_id'`,
      );
      expect(customerIdColumn.rows).toEqual([
        { data_type: "text", is_nullable: "YES", column_default: null },
      ]);

      const contacts = await client.query(
        `SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'vendor_profile' AND column_name = 'public_contacts'`,
      );
      expect(contacts.rows).toEqual([
        { data_type: "jsonb", is_nullable: "YES", column_default: null },
      ]);

      const listingColumns = await client.query<{ column_name: string }>(
        `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'catalog_listing'
          AND column_name = ANY($1::text[])
        ORDER BY column_name;
      `,
        [
          [
            "price_uah",
            "listing_type",
            "category_slug",
            "service_format",
            "duration",
          ],
        ],
      );
      expect(listingColumns.rows.map((row) => row.column_name)).toEqual([
        "category_slug",
        "duration",
        "listing_type",
        "price_uah",
        "service_format",
      ]);

      const detailColumns = await client.query<{
        column_name: string;
        data_type: string;
        is_nullable: string;
      }>(
        `
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'catalog_listing'
          AND column_name = ANY($1::text[])
      `,
        [Object.keys(LISTING_DETAIL_COLUMNS)],
      );
      expect(detailColumns.rows).toHaveLength(
        Object.keys(LISTING_DETAIL_COLUMNS).length,
      );
      expect(detailColumns.rows).toEqual(
        expect.arrayContaining(
          Object.entries(LISTING_DETAIL_COLUMNS).map(
            ([column_name, data_type]) => ({
              column_name,
              data_type,
              is_nullable: "YES",
            }),
          ),
        ),
      );

      const mediaColumns = await client.query<{ column_name: string }>(
        `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'listing_media'
          AND column_name = ANY($1::text[])
        ORDER BY column_name;
      `,
        [
          [
            "id",
            "listing_id",
            "vendor_id",
            "storage_key",
            "mime_type",
            "width",
            "height",
            "size_bytes",
            "position",
          ],
        ],
      );
      expect(mediaColumns.rows.map((row) => row.column_name)).toEqual([
        "height",
        "id",
        "listing_id",
        "mime_type",
        "position",
        "size_bytes",
        "storage_key",
        "vendor_id",
        "width",
      ]);

      const constraints = await client.query<{ conname: string }>(
        `
        SELECT conname
        FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace
          AND conname = ANY($1::text[])
        ORDER BY conname;
      `,
        [EXPECTED_CONSTRAINTS],
      );

      expect(constraints.rows.map((row) => row.conname)).toEqual(
        [...EXPECTED_CONSTRAINTS].sort(),
      );
      const indexes = await client.query<{ indexname: string }>(
        `
        SELECT indexname
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname = ANY($1::text[])
        ORDER BY indexname;
      `,
        [EXPECTED_INDEXES],
      );

      expect(indexes.rows.map((row) => row.indexname)).toEqual(
        [...EXPECTED_INDEXES].sort(),
      );

      const membershipIndex = await client.query<{
        indisunique: boolean;
        predicate: string | null;
      }>(
        `
        SELECT
          index_class.relname AS indexname,
          pg_index.indisunique,
          pg_get_expr(pg_index.indpred, pg_index.indrelid) AS predicate
        FROM pg_index
        INNER JOIN pg_class AS index_class
          ON index_class.oid = pg_index.indexrelid
        WHERE index_class.relname = 'UQ_vendor_member_active_auth_identity_id';
      `,
      );

      expect(membershipIndex.rows).toHaveLength(1);
      expect(membershipIndex.rows[0]?.indisunique).toBe(true);
      expect(membershipIndex.rows[0]?.predicate).toMatch(
        /active\s*=\s*true.*deleted_at\s+IS\s+NULL/,
      );

      const mediaPositionIndex = await client.query<{
        indisunique: boolean;
        predicate: string | null;
      }>(
        `
        SELECT
          index_class.relname AS indexname,
          pg_index.indisunique,
          pg_get_expr(pg_index.indpred, pg_index.indrelid) AS predicate
        FROM pg_index
        INNER JOIN pg_class AS index_class
          ON index_class.oid = pg_index.indexrelid
        WHERE index_class.relname = 'UQ_listing_media_active_listing_position';
      `,
      );

      expect(mediaPositionIndex.rows).toHaveLength(1);
      expect(mediaPositionIndex.rows[0]?.indisunique).toBe(true);
      expect(mediaPositionIndex.rows[0]?.predicate).toMatch(
        /deleted_at\s+IS\s+NULL/,
      );

      const customerInquiryIndex = await client.query<{
        indisunique: boolean;
        predicate: string | null;
      }>(
        `
        SELECT
          index_class.relname AS indexname,
          pg_index.indisunique,
          pg_get_expr(pg_index.indpred, pg_index.indrelid) AS predicate
        FROM pg_index
        INNER JOIN pg_class AS index_class
          ON index_class.oid = pg_index.indexrelid
        WHERE index_class.relname = 'IDX_listing_inquiry_customer_last_message_at';
      `,
      );

      expect(customerInquiryIndex.rows).toHaveLength(1);
      expect(customerInquiryIndex.rows[0]?.indisunique).toBe(false);
      expect(customerInquiryIndex.rows[0]?.predicate).toMatch(
        /deleted_at\s+IS\s+NULL/,
      );

      // Column order and direction are contractual (keyset pagination):
      // exactly (customer_id ASC, last_message_at DESC). indoption bit 0
      // marks a DESC column; indkey lists attribute numbers in index order.
      const customerInquiryIndexColumns = await client.query<{
        columns: string[];
        descending: boolean[];
      }>(
        `
        SELECT
          array_agg(attr.attname ORDER BY key_ord.ordinality) AS columns,
          array_agg(
            (((string_to_array(pg_index.indoption::text, ' ')::int[])[key_ord.ordinality] & 1) <> 0)
            ORDER BY key_ord.ordinality
          ) AS descending
        FROM pg_index
        INNER JOIN pg_class AS index_class
          ON index_class.oid = pg_index.indexrelid
        INNER JOIN LATERAL unnest(
          string_to_array(pg_index.indkey::text, ' ')::smallint[]
        ) WITH ORDINALITY AS key_ord(attnum, ordinality) ON true
        INNER JOIN pg_attribute AS attr
          ON attr.attrelid = pg_index.indrelid
          AND attr.attnum = key_ord.attnum
        WHERE index_class.relname = 'IDX_listing_inquiry_customer_last_message_at'
        GROUP BY pg_index.indexrelid;
      `,
      );

      expect(customerInquiryIndexColumns.rows).toHaveLength(1);
      // The pg driver may hand array_agg results back as text literals
      // ("{a,b}") instead of JS arrays depending on the expression type.
      const asStringArray = (value: unknown): string[] => {
        if (Array.isArray(value)) return value.map(String);
        if (
          typeof value === "string" &&
          value.startsWith("{") &&
          value.endsWith("}")
        ) {
          const inner = value.slice(1, -1).trim();
          return inner.length ? inner.split(",") : [];
        }
        return [];
      };
      const indexRow = customerInquiryIndexColumns.rows[0] as
        { columns: unknown; descending: unknown } | undefined;
      expect(asStringArray(indexRow?.columns)).toEqual([
        "customer_id",
        "last_message_at",
      ]);
      expect(
        asStringArray(indexRow?.descending).map(
          (flag) => flag === "true" || flag === "t",
        ),
      ).toEqual([false, true]);
    } finally {
      await client.end();
    }
  });
});
