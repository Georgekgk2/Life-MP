import type { MedusaContainer } from "@medusajs/framework/types";
import { MARKETPLACE_MODULE } from "../modules/marketplace/constants.js";

const OPT_IN_ENV = "INQUIRY_RETENTION_ANONYMIZE_ENABLED";
const JOB_NAME = "archived-inquiry-retention";

type RetentionService = {
  anonymizeExpiredArchivedInquiries: (input: {
    actorId: string;
    actorType: "system";
    execute: boolean;
  }) => Promise<{
    eligibleCount: number;
    anonymizedCount: number;
    cutoff: Date;
  }>;
};
type Logger = {
  info: (message: string) => void;
  warn: (message: string) => void;
};

export default async function anonymizeExpiredInquiriesJob(
  container: MedusaContainer,
): Promise<void> {
  const logger = container.resolve("logger") as Logger;
  const enabled = process.env[OPT_IN_ENV] === "true";
  try {
    const service = container.resolve(MARKETPLACE_MODULE) as RetentionService;
    const result = await service.anonymizeExpiredArchivedInquiries({
      actorId: JOB_NAME,
      actorType: "system",
      execute: enabled,
    });
    logger.info(
      `[${JOB_NAME}] mode=${enabled ? "enabled" : "dry-run"} eligible=${result.eligibleCount} anonymized=${result.anonymizedCount} batch_limit=500 has_more_possible=${result.eligibleCount === 500}`,
    );
  } catch {
    logger.warn(`[${JOB_NAME}] retention pass failed`);
    throw new Error("Archived inquiry retention failed.");
  }
}

export const config = {
  name: JOB_NAME,
  schedule: "0 3 * * *",
};
