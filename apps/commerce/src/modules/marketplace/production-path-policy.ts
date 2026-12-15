/**
 * Deny-by-default allowlist for the `/admin` and `/auth` namespaces outside
 * development and test. Pure functions over the raw request target, so the
 * decision never depends on how Express normalizes or decodes a path.
 */

const SAFE_PATH = /^(?:\/[A-Za-z0-9_-]+)+$/;

const STAFF_ADMIN_PREFIX = "/admin/marketplace";
export const STAFF_ADMIN_RESOURCES = [
  "artisan-applications",
  "listings",
  "listing-reviews",
] as const;

const VENDOR_AUTH_PATHS: readonly string[] = [
  "/auth/vendor/emailpass",
  "/auth/vendor/emailpass/register",
  "/auth/vendor/emailpass/reset-password",
  "/auth/vendor/emailpass/update",
];
const CUSTOMER_AUTH_PATHS: readonly string[] = [
  "/auth/customer/emailpass",
  "/auth/customer/emailpass/register",
  "/auth/customer/emailpass/reset-password",
  "/auth/customer/emailpass/update",
];
const STAFF_LOGIN_PATH = "/auth/user/emailpass";

/**
 * Returns the path only when it is in its one canonical spelling. Encoded
 * characters, dot segments, empty segments (`//`), trailing slashes and
 * absolute-form targets all yield `null`, which callers treat as denied.
 */
export function canonicalPath(rawUrl: string | undefined): string | null {
  const path = (rawUrl ?? "").split("?", 1)[0] ?? "";
  return SAFE_PATH.test(path) ? path : null;
}

export function isProductionAdminPathAllowed(
  rawUrl: string | undefined,
  closedBeta: boolean,
): boolean {
  const path = canonicalPath(rawUrl);
  if (!closedBeta || !path) return false;
  if (path === `${STAFF_ADMIN_PREFIX}/me`) return true;
  return STAFF_ADMIN_RESOURCES.some((resource) => {
    const base = `${STAFF_ADMIN_PREFIX}/${resource}`;
    return path === base || path.startsWith(`${base}/`);
  });
}

/**
 * Login and registration are POST only: Medusa also serves
 * `GET /auth/:actor/:provider`, which would skip the POST rate limiters.
 */
export function isProductionAuthRequestAllowed(
  method: string | undefined,
  rawUrl: string | undefined,
  closedBeta: boolean,
): boolean {
  const path = canonicalPath(rawUrl);
  if (!closedBeta || !path || method !== "POST") return false;
  return (
    path === STAFF_LOGIN_PATH ||
    VENDOR_AUTH_PATHS.includes(path) ||
    CUSTOMER_AUTH_PATHS.includes(path)
  );
}
