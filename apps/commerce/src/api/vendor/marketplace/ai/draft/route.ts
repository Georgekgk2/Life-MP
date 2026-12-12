import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import sharp from "sharp";
import { readGeminiConfig } from "../../../../../modules/ai-draft/config.js";
import {
  generateListingDraftWithOpenAi,
  readOpenAiConfig,
} from "../../../../../modules/ai-draft/provider.js";
import {
  aiDraftFieldsSchema,
  generateListingDraftWithGemini,
  type AiDraftRequest,
} from "../../../../../modules/ai-draft/gemini-client.js";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import {
  createSemaphore,
  detectListingImageFormat,
} from "../../../../../modules/marketplace/listing-media-image.js";
import type MarketplaceModuleService from "../../../../../modules/marketplace/service.js";

type AiDraftRouteRequest = MedusaRequest & {
  vendorMember?: { vendor_id: string };
  files?: { buffer: Buffer }[];
};

const processOnePhoto = createSemaphore(1);

async function resizePhoto(
  buffer: Buffer,
): Promise<AiDraftRequest["images"][number]> {
  return processOnePhoto(async () => {
    const format = detectListingImageFormat(buffer);
    if (!format) throw new Error("invalid_image");

    const image = sharp(buffer, {
      limitInputPixels: 40_000_000,
      failOn: "error",
    });
    if ((await image.metadata()).format !== format)
      throw new Error("invalid_image");
    // Apply orientation to pixels first; sharp strips the metadata by default.
    const resized = await image
      .autoOrient()
      .resize(768, 768, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 75 })
      .timeout({ seconds: 5 })
      .toBuffer();
    return { base64: resized.toString("base64"), mimeType: "image/webp" };
  });
}

export async function POST(req: AiDraftRouteRequest, res: MedusaResponse) {
  const config = readGeminiConfig();
  const openAiConfig = readOpenAiConfig();
  if (!config && !openAiConfig.draftEnabled) {
    return res.status(503).json({
      code: "ai_unavailable",
      message: "AI draft assistant is not configured.",
    });
  }
  const vendorId = req.vendorMember?.vendor_id;
  if (!vendorId) {
    return res
      .status(401)
      .json({ code: "unauthorized", message: "Authentication required." });
  }

  const multipart = Boolean(req.is("multipart/form-data"));
  const parsed = aiDraftFieldsSchema.safeParse(req.body);
  if ((!multipart && !req.is("application/json")) || !parsed.success) {
    return res
      .status(400)
      .json({ code: "validation", message: "Invalid draft input." });
  }

  const files = multipart ? (req.files ?? []) : [];
  if (files.length > 0 && !config) {
    return res.status(503).json({
      code: "ai_unavailable",
      message: "AI photo assistance is not configured.",
    });
  }
  const { mode, note, currentTitle, currentDescription } = parsed.data;
  if (
    !files.length &&
    !note &&
    !(mode === "improve_description" && (currentTitle || currentDescription))
  ) {
    return res.status(400).json({
      code: "validation",
      message: "Provide a photo, a note, or existing text to improve.",
    });
  }

  const images: AiDraftRequest["images"] = [];
  try {
    for (const { buffer } of files) images.push(await resizePhoto(buffer));
  } catch {
    return res
      .status(400)
      .json({ code: "validation", message: "Invalid or unsupported photo." });
  }

  const service =
    req.scope.resolve<MarketplaceModuleService>(MARKETPLACE_MODULE);
  const [vendor, [profile], listings] = await Promise.all([
    service.retrieveVendor(vendorId, { select: ["name"] }),
    service.listVendorProfiles(
      { vendor_id: vendorId },
      { select: ["summary"], take: 1 },
    ),
    service.listCatalogListings(
      { vendor_id: vendorId },
      {
        select: ["title", "category_slug", "listing_type"],
        order: { created_at: "DESC", id: "DESC" },
        take: 5,
      },
    ),
  ]);

  try {
    const request: AiDraftRequest = {
      ...parsed.data,
      images,
      workshopContext: {
        workshopName: vendor.name,
        summary: profile?.summary ?? null,
        recentListings: listings.map(
          ({ title, category_slug, listing_type }) => ({
            title,
            category_slug: category_slug ?? null,
            listing_type,
          }),
        ),
      },
    };
    const startedAt = Date.now();
    let draft: Awaited<ReturnType<typeof generateListingDraftWithGemini>>;
    if (openAiConfig.draftEnabled && images.length === 0) {
      try {
        draft = await generateListingDraftWithOpenAi(
          request,
          openAiConfig.draftReasoning,
        );
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        const remainingMs = 100_000 - (Date.now() - startedAt);
        if (
          !config ||
          !/^ai_(?:timeout|unavailable)$/.test(code) ||
          remainingMs < 1_000
        ) {
          throw error;
        }
        draft = await generateListingDraftWithGemini(
          { ...config, timeoutMs: remainingMs },
          request,
        );
      }
    } else if (config) {
      draft = await generateListingDraftWithGemini(config, request);
    } else {
      return res.status(503).json({
        code: "ai_unavailable",
        message: "AI draft assistance is not configured.",
      });
    }
    return res.status(200).json({ draft });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "ai_quota") {
      return res.status(429).json({
        code: "rate_limited",
        message: "AI request budget is unavailable.",
      });
    }
    if (code === "ai_timeout") {
      return res
        .status(504)
        .json({ code: "ai_timeout", message: "AI draft request timed out." });
    }
    if (code === "gemini_http_429") {
      return res.status(429).json({
        code: "rate_limited",
        message: "AI draft request limit reached.",
      });
    }
    if (code === "gemini_timeout") {
      return res
        .status(504)
        .json({ code: "ai_timeout", message: "AI draft request timed out." });
    }
    return res
      .status(502)
      .json({ code: "ai_failed", message: "Could not generate a draft." });
  }
}
