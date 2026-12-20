import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../../src/types/service-types.js";

type PrivacyService = MarketplaceServiceType & {
  createListingInquiries(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  createInquiryMessages(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  listListingInquiries(
    query: Record<string, unknown>,
  ): Promise<Record<string, unknown>[]>;
  listInquiryMessages(
    query: Record<string, unknown>,
  ): Promise<Record<string, unknown>[]>;
  createArtisanApplications(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  listArtisanApplications(
    query: Record<string, unknown>,
  ): Promise<Record<string, unknown>[]>;
  manageArtisanApplicationPrivacy(input: {
    applicationId: string;
    actorId: string;
    action: "record_request" | "anonymize";
  }): Promise<unknown>;
  anonymizeExpiredArchivedInquiries(input: {
    actorId: string;
    execute: boolean;
    now?: Date;
  }): Promise<{ eligibleCount: number; anonymizedCount: number; cutoff: Date }>;
  reviewArtisanApplication(input: {
    applicationId: string;
    actorId: string;
    status: "under_review" | "approved" | "rejected";
    reviewerNotes: string | null;
    reviewedAt: Date;
  }): Promise<unknown>;
};

medusaIntegrationTestRunner({
  inApp: true,
  testSuite: ({ getContainer }) => {
    it("anonymizes only expired archived inquiries and safely retries", async () => {
      const service = getContainer().resolve(
        MARKETPLACE_MODULE,
      ) as PrivacyService;
      const now = new Date("2026-12-20T12:00:00.000Z");
      const id = `privacy-retention-${Date.now()}`;
      const inquiry = await service.createListingInquiries({
        id,
        listing_id: "synthetic-listing",
        vendor_id: "synthetic-vendor",
        customer_id: "customer-private",
        buyer_name: "Private Buyer",
        buyer_contact_channel: "email",
        buyer_contact_value: "buyer@example.invalid",
        buyer_token_hash: `privacy-token-${id}`,
        buyer_token_expires_at: new Date("2027-12-20T00:00:00.000Z"),
        status: "archived",
        archived_at: new Date("2025-12-19T00:00:00.000Z"),
        last_message_at: new Date("2025-12-19T00:00:00.000Z"),
      });
      await service.createInquiryMessages({
        inquiry_id: id,
        sender: "buyer",
        body: "Private conversation content",
      });
      const recentId = `privacy-retention-recent-${Date.now()}`;
      await service.createListingInquiries({
        id: recentId,
        listing_id: "synthetic-listing",
        vendor_id: "synthetic-vendor",
        buyer_name: "Recent Buyer",
        buyer_contact_channel: "email",
        buyer_contact_value: "recent@example.invalid",
        buyer_token_hash: `privacy-token-${recentId}`,
        buyer_token_expires_at: new Date("2027-12-20T00:00:00.000Z"),
        status: "archived",
        archived_at: new Date("2026-12-19T00:00:00.000Z"),
        last_message_at: new Date("2026-12-19T00:00:00.000Z"),
      });

      await expect(
        service.anonymizeExpiredArchivedInquiries({
          actorId: "test-operator",
          execute: false,
          now,
        }),
      ).resolves.toMatchObject({ eligibleCount: 1, anonymizedCount: 0 });
      await expect(
        service.anonymizeExpiredArchivedInquiries({
          actorId: "test-operator",
          execute: true,
          now,
        }),
      ).resolves.toMatchObject({ eligibleCount: 1, anonymizedCount: 1 });
      await expect(
        service.anonymizeExpiredArchivedInquiries({
          actorId: "test-operator",
          execute: true,
          now,
        }),
      ).resolves.toMatchObject({ eligibleCount: 0, anonymizedCount: 0 });

      const [saved] = await service.listListingInquiries({ id });
      expect(saved).toMatchObject({
        id: String(inquiry["id"]),
        status: "archived",
        customer_id: null,
        buyer_name: "Знеособлено",
        buyer_contact_value: "",
        retention_anonymized_at: expect.anything(),
      });
      const [message] = await service.listInquiryMessages({ inquiry_id: id });
      expect(message?.["body"]).toContain("знеособлено");
      expect(message?.["body"]).not.toContain("Private conversation content");
      const [recent] = await service.listListingInquiries({ id: recentId });
      expect(recent).toMatchObject({
        buyer_name: "Recent Buyer",
        retention_anonymized_at: null,
      });
    });

    it("records and anonymizes an artisan request atomically, then blocks review", async () => {
      const service = getContainer().resolve(
        MARKETPLACE_MODULE,
      ) as PrivacyService;
      const id = `privacy-application-${Date.now()}`;
      await service.createArtisanApplications({
        id,
        name: "Private Applicant",
        workshop_name: "Private Workshop",
        category: "ceramics",
        description: "Private application detail",
        email: "applicant@example.invalid",
        phone: "+380000000000",
        portfolio_url: "https://example.invalid/portfolio",
        status: "pending",
      });
      await service.manageArtisanApplicationPrivacy({
        applicationId: id,
        actorId: "test-operator",
        action: "record_request",
      });
      await service.manageArtisanApplicationPrivacy({
        applicationId: id,
        actorId: "test-operator",
        action: "anonymize",
      });
      await expect(
        service.reviewArtisanApplication({
          applicationId: id,
          actorId: "test-operator",
          status: "approved",
          reviewerNotes: "should be blocked",
          reviewedAt: new Date(),
        }),
      ).rejects.toThrow();
      const [saved] = await service.listArtisanApplications({ id });
      expect(saved).toMatchObject({
        id,
        name: "Знеособлено",
        workshop_name: "Знеособлено",
        category: "",
        description: "",
        email: "",
        phone: "",
        portfolio_url: null,
        privacy_deletion_requested_at: expect.anything(),
        privacy_anonymized_at: expect.anything(),
      });
    });
  },
});
