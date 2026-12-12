import { describe, expect, it, vi } from "vitest";
import MarketplaceModuleService from "../src/modules/marketplace/service";

type QueryManager = {
  execute: ReturnType<typeof vi.fn>;
  flush: ReturnType<typeof vi.fn>;
};

type TestService = MarketplaceModuleService & {
  updateCatalogListings: ReturnType<typeof vi.fn>;
  softDeleteCatalogListings: ReturnType<typeof vi.fn>;
  createAuditEvents: ReturnType<typeof vi.fn>;
  createModerationDecisions: ReturnType<typeof vi.fn>;
};

const listingId = "lst_atomic";
const vendorId = "vendor_atomic";
const timestamp = new Date("2026-12-12T12:00:00.123Z");

function createService(manager: QueryManager, state: () => string) {
  const service = Object.create(
    MarketplaceModuleService.prototype,
  ) as TestService;
  service.updateCatalogListings = vi.fn(async (data) => ({
    id: listingId,
    state: data.state ?? state(),
    updated_at: timestamp,
  }));
  service.softDeleteCatalogListings = vi.fn().mockResolvedValue({});
  service.createAuditEvents = vi.fn().mockResolvedValue({ id: "audit_1" });
  service.createModerationDecisions = vi
    .fn()
    .mockResolvedValue({ id: "decision_1" });
  return { service, tx: { transactionManager: manager } };
}

describe("catalog listing transitions are serialized and revision checked", () => {
  it("allows only one of two simultaneous submit attempts", async () => {
    let currentState = "draft";
    let tail = Promise.resolve();
    let releaseHeldLock: (() => void) | undefined;
    const manager: QueryManager = {
      flush: vi.fn(),
      execute: vi.fn(async (query: string) => {
        if (!query.includes("FOR UPDATE")) {
          return [
            {
              id: listingId,
              vendor_id: vendorId,
              state: currentState,
              updated_at: timestamp,
            },
          ];
        }
        const previous = tail;
        let release!: () => void;
        tail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        releaseHeldLock = release;
        return [
          {
            id: listingId,
            vendor_id: vendorId,
            state: currentState,
            updated_at: timestamp,
          },
        ];
      }),
    };
    const { service, tx } = createService(manager, () => currentState);
    service.updateCatalogListings.mockImplementation(async (data) => {
      currentState = data.state;
      return { id: listingId, state: currentState, updated_at: timestamp };
    });
    service.createAuditEvents.mockImplementation(async () => {
      releaseHeldLock?.();
      return { id: "audit_1" };
    });

    const submit = () =>
      (
        service as unknown as {
          submitCatalogListing_: (
            input: object,
            context: object,
          ) => Promise<unknown>;
        }
      ).submitCatalogListing_(
        { listingId, vendorId, actorId: "artisan_1" },
        tx,
      );
    const results = await Promise.allSettled([submit(), submit()]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(
      1,
    );
    expect(manager.execute).toHaveBeenCalledTimes(3);
    expect(manager.execute.mock.calls[0]?.[0]).toContain("FOR UPDATE");
    expect(service.updateCatalogListings).toHaveBeenCalledTimes(1);
    expect(service.createAuditEvents).toHaveBeenCalledTimes(1);
  });

  it("rejects an edit if the row version changed after the form was loaded", async () => {
    const manager: QueryManager = {
      flush: vi.fn(),
      execute: vi.fn().mockResolvedValue([
        {
          id: listingId,
          vendor_id: vendorId,
          state: "submitted",
          updated_at: timestamp,
        },
      ]),
    };
    const { service, tx } = createService(manager, () => "submitted");
    const update = (
      service as unknown as {
        updateVendorCatalogListing_: (
          input: object,
          context: object,
        ) => Promise<unknown>;
      }
    ).updateVendorCatalogListing_;

    await expect(
      update.call(
        service,
        {
          listingId,
          vendorId,
          expectedUpdatedAt: "2026-12-12T12:00:00.123Z",
          updates: { title: "Changed after submit" },
          actorId: "artisan_1",
        },
        tx,
      ),
    ).rejects.toThrow("Неможливо редагувати позицію під час перевірки.");
    expect(service.updateCatalogListings).not.toHaveBeenCalled();
  });

  it("rejects an automated verdict for a different listing revision", async () => {
    const newerTimestamp = new Date(timestamp.getTime() + 1);
    const manager: QueryManager = {
      flush: vi.fn(),
      execute: vi.fn().mockResolvedValue([
        {
          id: listingId,
          vendor_id: vendorId,
          state: "submitted",
          updated_at: newerTimestamp,
        },
      ]),
    };
    const { service, tx } = createService(manager, () => "submitted");
    const decide = (
      service as unknown as {
        decideCatalogListing_: (
          input: object,
          context: object,
        ) => Promise<unknown>;
      }
    ).decideCatalogListing_;

    await expect(
      decide.call(
        service,
        {
          listingId,
          reviewerId: "system:auto-approve",
          reviewerRole: "platform_admin",
          targetState: "approved",
          expectedState: "submitted",
          expectedUpdatedAt: timestamp.toISOString(),
        },
        tx,
      ),
    ).rejects.toThrow("Версія позиції змінилася. Перевірте її повторно.");
    expect(service.updateCatalogListings).not.toHaveBeenCalled();
    expect(service.createModerationDecisions).not.toHaveBeenCalled();
  });

  it("rejects a stale vendor archive after another actor changed the revision", async () => {
    const manager: QueryManager = {
      execute: vi.fn().mockResolvedValue([
        {
          id: listingId,
          vendor_id: vendorId,
          state: "approved",
          updated_at: new Date(timestamp.getTime() + 1),
        },
      ]),
      flush: vi.fn(),
    };
    const { service, tx } = createService(manager, () => "approved");
    const archive = (
      service as unknown as {
        archiveVendorCatalogListing_: (
          input: object,
          context: object,
        ) => Promise<void>;
      }
    ).archiveVendorCatalogListing_;

    await expect(
      archive.call(
        service,
        {
          listingId,
          vendorId,
          actorId: "artisan_1",
          expectedUpdatedAt: timestamp.toISOString(),
        },
        tx,
      ),
    ).rejects.toThrow("Позицію змінено паралельно.");
    expect(manager.execute.mock.calls[0]?.[0]).toContain("FOR UPDATE");
    expect(service.updateCatalogListings).not.toHaveBeenCalled();
    expect(service.softDeleteCatalogListings).not.toHaveBeenCalled();
    expect(service.createAuditEvents).not.toHaveBeenCalled();
  });
});
