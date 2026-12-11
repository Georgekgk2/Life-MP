import type { ExecArgs } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { createUsersWorkflow } from "@medusajs/core-flows";
import { z } from "zod";
import { MARKETPLACE_MODULE, staffRoles } from "../modules/marketplace/constants";

/**
 * Creates one staff account for moderation. Run with `medusa exec`:
 *
 *   STAFF_EMAIL, STAFF_ROLE, STAFF_PASSWORD in the environment only.
 *
 * Safe to repeat: an existing account keeps its password and only gets the
 * requested role. Messages never include the email or the password.
 */

const PROVIDER = "emailpass";
const LOG_PREFIX = "[create-staff-user]";

const staffEnvSchema = z.object({
  // The storefront lowercases emails on login and Medusa compares exactly.
  email: z
    .string()
    .trim()
    .max(254)
    .email()
    .transform((value) => value.toLowerCase()),
  role: z.enum(staffRoles),
});
const staffPasswordSchema = z.string().min(12).max(128);

type AuthIdentity = {
  id: string;
  app_metadata?: Record<string, unknown> | null;
};

type AuthService = {
  listProviderIdentities: (
    query: Record<string, unknown>,
    config: Record<string, unknown>,
  ) => Promise<{ auth_identity?: AuthIdentity | null }[]>;
  register: (
    provider: string,
    data: { body: Record<string, string> },
  ) => Promise<{ success: boolean; authIdentity?: AuthIdentity }>;
  updateAuthIdentities: (data: {
    id: string;
    app_metadata: Record<string, unknown>;
  }) => Promise<unknown>;
};

type UserService = {
  listUsers: (query: Record<string, unknown>) => Promise<{ id: string }[]>;
};

type StaffService = {
  listStaffRoleAssignments: (
    query: Record<string, unknown>,
  ) => Promise<{ id: string; role: string }[]>;
  createStaffRoleAssignments: (
    data: Record<string, unknown>,
  ) => Promise<unknown>;
  updateStaffRoleAssignments: (
    data: Record<string, unknown>,
  ) => Promise<unknown>;
  createAuditEvents: (data: Record<string, unknown>) => Promise<unknown>;
};

function fail(message: string): never {
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    `${LOG_PREFIX} ${message}`,
  );
}

function readPassword(): string {
  const parsed = staffPasswordSchema.safeParse(process.env["STAFF_PASSWORD"]);
  return parsed.success
    ? parsed.data
    : fail("STAFF_PASSWORD must be 12 to 128 characters long.");
}

export default async function createStaffUser({ container }: ExecArgs) {
  const env = staffEnvSchema.safeParse({
    email: process.env["STAFF_EMAIL"],
    role: process.env["STAFF_ROLE"],
  });
  if (!env.success) {
    fail(
      `STAFF_EMAIL must be a valid email and STAFF_ROLE one of: ${staffRoles.join(", ")}.`,
    );
  }
  const { email, role } = env.data;

  const authService = container.resolve(
    Modules.AUTH,
  ) as unknown as AuthService;
  const userService = container.resolve(
    Modules.USER,
  ) as unknown as UserService;

  const [existingUser] = await userService.listUsers({ email });
  const [providerIdentity] = await authService.listProviderIdentities(
    { entity_id: email, provider: PROVIDER },
    { relations: ["auth_identity"] },
  );
  const linkedUserId = providerIdentity?.auth_identity?.app_metadata?.[
    "user_id"
  ];
  // An identity that belongs to an artisan, or that someone else registered
  // with a password we do not know, must never become a staff login.
  if (providerIdentity && (!existingUser || linkedUserId !== existingUser.id)) {
    fail(
      "A login with this email already exists and is not a staff account. Use another email.",
    );
  }

  const password = providerIdentity ? null : readPassword();
  const userId = existingUser?.id ?? (await createUser(container, email));

  if (password !== null) {
    const registration = await authService.register(PROVIDER, {
      body: { email, password },
    });
    if (!registration.success || !registration.authIdentity) {
      fail("Could not create the login. Run the script again.");
    }
    await authService.updateAuthIdentities({
      id: registration.authIdentity.id,
      app_metadata: { user_id: userId },
    });
  }

  const roleChanged = await ensureRole(container, userId, role);
  console.log(
    `${LOG_PREFIX} user=${userId} role=${role} login=${password === null ? "unchanged" : "created"} role_assignment=${roleChanged ? "updated" : "unchanged"}`,
  );
}

async function createUser(
  container: ExecArgs["container"],
  email: string,
): Promise<string> {
  try {
    const { result } = await createUsersWorkflow(container).run({
      input: { users: [{ email }] },
    });
    const [user] = result;
    if (user) return user.id;
  } catch {
    // Medusa puts the email into this error, so it is not rethrown as is.
  }
  return fail("Could not create the Medusa user.");
}

async function ensureRole(
  container: ExecArgs["container"],
  userId: string,
  role: (typeof staffRoles)[number],
): Promise<boolean> {
  const marketplaceService = container.resolve(
    MARKETPLACE_MODULE,
  ) as unknown as StaffService;
  const [assignment] = await marketplaceService.listStaffRoleAssignments({
    user_id: userId,
  });
  if (assignment?.role === role) return false;

  if (assignment) {
    await marketplaceService.updateStaffRoleAssignments({
      id: assignment.id,
      role,
    });
  } else {
    await marketplaceService.createStaffRoleAssignments({
      user_id: userId,
      role,
    });
  }
  await marketplaceService.createAuditEvents({
    actor_id: "operator_cli",
    actor_type: "operator",
    action: assignment ? "staff_role.changed" : "staff_role.assigned",
    tenant_id: null,
    listing_id: null,
    payload: {
      user_id: userId,
      from_role: assignment?.role ?? null,
      to_role: role,
    },
  });
  return true;
}
