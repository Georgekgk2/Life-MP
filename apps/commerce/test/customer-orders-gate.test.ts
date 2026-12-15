import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  GET as listOrders,
  POST as createOrder,
} from "../src/api/store/customer/orders/route";
import { GET as getOrderDetail } from "../src/api/store/customer/orders/[order_number]/route";
import { POST as createOrderLineReview } from "../src/api/store/customer/order-lines/[order_line_id]/review/route";
import { GET as listProductReviews } from "../src/api/store/catalog/products/[product_id]/reviews/route";

function createMockReqRes(params: Record<string, string> = {}) {
  const jsonMock = vi.fn();
  const statusMock = vi.fn().mockReturnValue({ json: jsonMock });
  const req = {
    params,
    body: {},
    headers: {},
    scope: {
      resolve: vi.fn(() => {
        throw new Error("service must not be resolved behind the gate");
      }),
    },
  } as unknown as MedusaRequest;
  const res = {
    status: statusMock,
    json: jsonMock,
  } as unknown as MedusaResponse;
  return { req, res, statusMock, jsonMock };
}

describe("synthetic customer orders/reviews gate in production mode", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    // Even with the synthetic flags accidentally set, production must not
    // serve the capability: both predicates require a local runtime.
    vi.stubEnv("ALLOW_SYNTHETIC_ORDERS", "true");
    vi.stubEnv("ALLOW_SYNTHETIC_REVIEWS", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("GET /store/customer/orders answers 503 capability_unavailable, not the local-mode 400 assert", async () => {
    const { req, res, statusMock, jsonMock } = createMockReqRes();
    await expect(listOrders(req, res)).resolves.toBeUndefined();
    expect(statusMock).toHaveBeenCalledWith(503);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "capability_unavailable" }),
    );
  });

  it("POST /store/customer/orders answers 503 capability_unavailable", async () => {
    const { req, res, statusMock, jsonMock } = createMockReqRes();
    await expect(createOrder(req, res)).resolves.toBeUndefined();
    expect(statusMock).toHaveBeenCalledWith(503);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "capability_unavailable" }),
    );
  });

  it("GET /store/customer/orders/:order_number answers 503 capability_unavailable", async () => {
    const { req, res, statusMock, jsonMock } = createMockReqRes({
      order_number: "SYN-1",
    });
    await expect(getOrderDetail(req, res)).resolves.toBeUndefined();
    expect(statusMock).toHaveBeenCalledWith(503);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "capability_unavailable" }),
    );
  });

  it("POST /store/customer/order-lines/:id/review answers 503 capability_unavailable", async () => {
    const { req, res, statusMock, jsonMock } = createMockReqRes({
      order_line_id: "line_1",
    });
    await expect(createOrderLineReview(req, res)).resolves.toBeUndefined();
    expect(statusMock).toHaveBeenCalledWith(503);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "capability_unavailable" }),
    );
  });

  it("GET /store/catalog/products/:id/reviews answers 503 capability_unavailable", async () => {
    const { req, res, statusMock, jsonMock } = createMockReqRes({
      product_id: "prod_1",
    });
    await expect(listProductReviews(req, res)).resolves.toBeUndefined();
    expect(statusMock).toHaveBeenCalledWith(503);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "capability_unavailable" }),
    );
  });

  it("in test runtime with synthetic orders enabled the gate does not short-circuit to 503", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const { req, res, statusMock } = createMockReqRes();
    // Past both gates the handler requires an authenticated actor, which the
    // stubbed request lacks — anything but the capability 503 proves the
    // reorder did not weaken the local-mode gate.
    await expect(listOrders(req, res)).rejects.toThrow();
    expect(statusMock).not.toHaveBeenCalledWith(503);
  });
});
