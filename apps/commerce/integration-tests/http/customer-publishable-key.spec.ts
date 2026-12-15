import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import jwt from "jsonwebtoken";
import { SYNTHETIC_PUBLISHABLE_KEY } from "../../src/api/middlewares";

type ErrorWithResponse = {
  response: {
    status: number;
    data: {
      message?: string;
    };
  };
};

/**
 * Regression coverage for the buyer-registration blocker: Medusa core's
 * publishable-key middleware (registered on `/store` before any custom
 * middleware) rejected every native customer request because the
 * storefront BFF sent no `x-publishable-api-key` header in production.
 * These tests send only the contained synthetic token seeded by
 * marketplace migration `Migration20261215130000` — no real publishable
 * key from the database/seed is used — and assert customer JWT auth is
 * still enforced behind the gate.
 *
 * Note: the Medusa test runner restores the database from a template
 * before each test, so the full register flow lives in a single `it`.
 */
medusaIntegrationTestRunner({
  inApp: true,
  env: {
    ALLOW_SYNTHETIC_CATALOG: "true",
  },
  testSuite: ({ api }) => {
    const email = `buyer.publishable.${Date.now()}@example.ua`;
    const password = "ValidPassword123!";

    const syntheticHeaders = {
      "x-publishable-api-key": SYNTHETIC_PUBLISHABLE_KEY,
    };

    it("rejects POST /store/customers without a publishable key header (core gate)", async () => {
      const response = await api
        .post("/store/customers", { email })
        .catch((err: unknown) => (err as ErrorWithResponse).response);
      expect(response.status).toEqual(400);
      expect(response.data.message).toContain("Publishable API key required");
    });

    it("rejects POST /store/customers with an unknown publishable key (core gate)", async () => {
      const response = await api
        .post(
          "/store/customers",
          { email },
          { headers: { "x-publishable-api-key": "pk_not_a_real_key" } },
        )
        .catch((err: unknown) => (err as ErrorWithResponse).response);
      expect(response.status).toEqual(400);
    });

    it("registers a customer end-to-end with only the synthetic publishable key", async () => {
      const syntheticEmail = `buyer.publishable.flow.${Date.now()}@example.ua`;

      const registerResponse = await api.post(
        "/auth/customer/emailpass/register",
        { email: syntheticEmail, password },
      );
      expect(registerResponse.status).toEqual(200);
      const actorlessToken = registerResponse.data.token as string;
      expect(actorlessToken).toBeTruthy();

      const createResponse = await api.post(
        "/store/customers",
        { email: syntheticEmail, first_name: "Тест" },
        {
          headers: {
            ...syntheticHeaders,
            authorization: `Bearer ${actorlessToken}`,
          },
        },
      );
      // Medusa's native POST /store/customers responds 200 (not 201).
      expect(createResponse.status).toEqual(200);
      expect(createResponse.data.customer).toEqual(
        expect.objectContaining({ email: syntheticEmail }),
      );
      const customerId = createResponse.data.customer.id as string;

      const loginResponse = await api.post("/auth/customer/emailpass", {
        email: syntheticEmail,
        password,
      });
      expect(loginResponse.status).toEqual(200);
      const customerToken = loginResponse.data.token as string;
      expect(customerToken).toBeTruthy();

      // The actorless identity must be linked to the created customer, so
      // the re-login token carries the customer as its actor.
      const loginPayload = jwt.decode(customerToken) as {
        actor_id?: string;
        auth_identity_id?: string;
      };
      const actorlessPayload = jwt.decode(actorlessToken) as {
        auth_identity_id?: string;
      };
      expect(loginPayload.actor_id).toBe(customerId);
      expect(loginPayload.auth_identity_id).toBe(
        actorlessPayload.auth_identity_id,
      );

      const meResponse = await api.get("/store/customers/me", {
        headers: {
          ...syntheticHeaders,
          authorization: `Bearer ${customerToken}`,
        },
      });
      expect(meResponse.status).toEqual(200);
      expect(meResponse.data.customer).toEqual(
        expect.objectContaining({ id: customerId, email: syntheticEmail }),
      );
    });

    it("still requires customer auth for GET /store/customers/me behind the gate", async () => {
      const response = await api
        .get("/store/customers/me", { headers: syntheticHeaders })
        .catch((err: unknown) => (err as ErrorWithResponse).response);
      expect(response.status).toEqual(401);
    });

    it("still rejects a wrong-password login with 401", async () => {
      const response = await api
        .post("/auth/customer/emailpass", {
          email,
          password: "WrongPassword123!",
        })
        .catch((err: unknown) => (err as ErrorWithResponse).response);
      expect(response.status).toEqual(401);
    });
  },
});
