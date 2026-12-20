import { describe, expect, it, vi } from "vitest";

vi.mock("../src/modules/marketplace/authorization.js", () => ({
  assertStaffRole: vi.fn().mockResolvedValue(undefined),
}));

import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import { POST as runInquiryRetention } from "../src/api/admin/marketplace/inquiries/retention/route.js";
import { POST as handleApplicationPrivacy } from "../src/api/admin/marketplace/artisan-applications/[id]/privacy/route.js";

function request(body: unknown, service: Record<string, unknown>) {
  return {
    body,
    params: { id: "app_1" },
    auth_context: { actor_id: "staff_1" },
    scope: {
      resolve: (key: string) =>
        key === MARKETPLACE_MODULE ? service : undefined,
    },
  } as never;
}

function response() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return res as unknown as Parameters<typeof runInquiryRetention>[1] &
    typeof res;
}

describe("privacy retention operator routes", () => {
  it("runs inquiry retention as a count-only dry run by default", async () => {
    const anonymizeExpiredArchivedInquiries = vi.fn().mockResolvedValue({
      eligibleCount: 1,
      anonymizedCount: 0,
      cutoff: new Date("2025-12-20T00:00:00.000Z"),
    });
    const res = response();
    await runInquiryRetention(
      request({}, { anonymizeExpiredArchivedInquiries }),
      res,
    );
    expect(anonymizeExpiredArchivedInquiries).toHaveBeenCalledWith({
      actorId: "staff_1",
      execute: false,
    });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        dry_run: true,
        eligible_count: 1,
        anonymized_count: 0,
        retention_months: 12,
      }),
    );
  });

  it("passes explicit retention authorization through to the transactional service", async () => {
    const anonymizeExpiredArchivedInquiries = vi.fn().mockResolvedValue({
      eligibleCount: 1,
      anonymizedCount: 1,
      cutoff: new Date("2025-12-20T00:00:00.000Z"),
    });
    const res = response();
    await runInquiryRetention(
      request(
        { execute: true, confirmation: "ANONYMIZE_EXPIRED_ARCHIVED_INQUIRIES" },
        {
          anonymizeExpiredArchivedInquiries,
        },
      ),
      res,
    );
    expect(anonymizeExpiredArchivedInquiries).toHaveBeenCalledWith({
      actorId: "staff_1",
      execute: true,
    });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        dry_run: false,
        anonymized_count: 1,
      }),
    );
  });

  it("routes artisan privacy requests through the transactional operator service", async () => {
    const manageArtisanApplicationPrivacy = vi.fn().mockResolvedValue({
      application_id: "app_1",
      requested_at: new Date("2026-12-20T00:00:00.000Z"),
      anonymized_at: null,
      already_done: false,
    });
    const res = response();
    await handleApplicationPrivacy(
      request(
        { action: "record_request" },
        { manageArtisanApplicationPrivacy },
      ),
      res,
    );
    expect(manageArtisanApplicationPrivacy).toHaveBeenCalledWith({
      applicationId: "app_1",
      actorId: "staff_1",
      action: "record_request",
    });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        application_id: "app_1",
        request_recorded: true,
        anonymized: false,
      }),
    );
  });
});
