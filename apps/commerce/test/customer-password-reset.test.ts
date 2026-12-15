import { beforeEach, describe, expect, it, vi } from "vitest";
import customerPasswordResetHandler, {
  config,
} from "../src/subscribers/customer-password-reset.js";
import { sendCustomerPasswordResetEmail } from "../src/utils/customer-email.js";

vi.mock("../src/utils/customer-email.js", () => ({
  sendCustomerPasswordResetEmail: vi.fn(),
}));

const sendMock = vi.mocked(sendCustomerPasswordResetEmail);

describe("customer password reset subscriber", () => {
  beforeEach(() => {
    sendMock.mockClear();
  });

  function handlerArgs(data: Record<string, unknown>) {
    const container = { resolve: vi.fn() };
    return {
      args: { event: { data }, container } as never,
      container,
    };
  }

  it("subscribes to auth.password_reset", () => {
    expect(config.event).toBe("auth.password_reset");
  });

  it("sends a reset email for customer actors", async () => {
    const { args, container } = handlerArgs({
      actor_type: "customer",
      entity_id: "buyer@example.ua",
      token: "tok123",
    });

    await customerPasswordResetHandler(args);

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(container, {
      identifier: "buyer@example.ua",
      token: "tok123",
    });
  });

  it.each([
    ["vendor", "artisan@example.ua"],
    ["user", "staff@example.ua"],
    [undefined, "buyer@example.ua"],
  ])("ignores actor_type %s", async (actorType, entityId) => {
    const { args } = handlerArgs({
      actor_type: actorType,
      entity_id: entityId,
      token: "tok123",
    });

    await customerPasswordResetHandler(args);

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("ignores events without a string identifier or token", async () => {
    for (const data of [
      { actor_type: "customer", entity_id: 42, token: "tok123" },
      { actor_type: "customer", entity_id: "buyer@example.ua", token: null },
      { actor_type: "customer" },
    ]) {
      const { args } = handlerArgs(data);
      await customerPasswordResetHandler(args);
      expect(sendMock).not.toHaveBeenCalled();
    }
  });
});
