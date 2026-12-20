import { afterEach, describe, expect, it, vi } from "vitest";
import retentionJob, {
  config,
} from "../src/jobs/anonymize-expired-inquiries.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";

afterEach(() => vi.unstubAllEnvs());

function container(
  service: Record<string, unknown>,
  logger = { info: vi.fn(), warn: vi.fn() },
) {
  return {
    logger,
    resolve: (key: string) =>
      key === "logger"
        ? logger
        : key === MARKETPLACE_MODULE
          ? service
          : undefined,
  } as never;
}

describe("archived inquiry retention job", () => {
  it("runs a dry-run unless the explicit environment opt-in is true", async () => {
    vi.stubEnv("INQUIRY_RETENTION_ANONYMIZE_ENABLED", "false");
    const anonymizeExpiredArchivedInquiries = vi.fn().mockResolvedValue({
      eligibleCount: 4,
      anonymizedCount: 0,
      cutoff: new Date("2025-12-20T03:00:00.000Z"),
    });
    const scope = container({ anonymizeExpiredArchivedInquiries });
    await retentionJob(scope);
    expect(anonymizeExpiredArchivedInquiries).toHaveBeenCalledWith({
      actorId: "archived-inquiry-retention",
      actorType: "system",
      execute: false,
    });
    expect(config.schedule).toBe("0 3 * * *");
  });

  it("enables anonymization only with the exact true opt-in", async () => {
    vi.stubEnv("INQUIRY_RETENTION_ANONYMIZE_ENABLED", "true");
    const anonymizeExpiredArchivedInquiries = vi.fn().mockResolvedValue({
      eligibleCount: 4,
      anonymizedCount: 4,
      cutoff: new Date("2025-12-20T03:00:00.000Z"),
    });
    await retentionJob(container({ anonymizeExpiredArchivedInquiries }));
    expect(anonymizeExpiredArchivedInquiries).toHaveBeenCalledWith({
      actorId: "archived-inquiry-retention",
      actorType: "system",
      execute: true,
    });
  });

  it("reports a sanitized failure and lets the scheduled run fail", async () => {
    vi.stubEnv("INQUIRY_RETENTION_ANONYMIZE_ENABLED", "true");
    const warn = vi.fn();
    const anonymizeExpiredArchivedInquiries = vi
      .fn()
      .mockRejectedValue(new Error("database details with private values"));
    await expect(
      retentionJob(
        container(
          { anonymizeExpiredArchivedInquiries },
          {
            info: vi.fn(),
            warn,
          },
        ),
      ),
    ).rejects.toThrow("Archived inquiry retention failed.");
    expect(warn).toHaveBeenCalledWith(
      "[archived-inquiry-retention] retention pass failed",
    );
    expect(warn.mock.calls.flat().join(" ")).not.toContain("private values");
  });
});
