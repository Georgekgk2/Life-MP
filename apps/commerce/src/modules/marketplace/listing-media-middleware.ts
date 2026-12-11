import { createPublicIntakeRateLimiter } from "./public-intake-middleware.js";

export const listingMediaUploadRateLimitOptions = {
  maxRequests: 60,
  globalMaxRequests: 600,
  windowMs: 15 * 60 * 1000,
  rejectionMessage: "Забагато завантажень фото. Будь ласка, спробуйте пізніше.",
} as const;

export const listingMediaUploadRateLimiter = createPublicIntakeRateLimiter(
  listingMediaUploadRateLimitOptions,
);
