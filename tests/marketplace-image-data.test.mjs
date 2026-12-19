import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeMarketplaceImage,
  MAX_IMAGE_BYTES,
} from "../scripts/generate-marketplace-images.mjs";

test("accepts supported JPEG, PNG, and WebP signatures", () => {
  const samples = [
    [Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg"],
    [Buffer.from("89504e470d0a1a0a", "hex"), "image/png"],
    [Buffer.from("RIFF0000WEBP"), "image/webp"],
  ];

  for (const [image, mimeType] of samples) {
    assert.deepEqual(
      decodeMarketplaceImage(image.toString("base64"), mimeType),
      image,
    );
  }
});

test("rejects malformed base64 and mismatched or unsupported formats", () => {
  assert.throws(
    () => decodeMarketplaceImage("not base64", "image/png"),
    /Invalid image data/,
  );
  const gif = Buffer.from("GIF89a").toString("base64");
  assert.throws(
    () => decodeMarketplaceImage(gif, "image/gif"),
    /not a supported image/,
  );
  assert.throws(
    () => decodeMarketplaceImage(gif, "image/png"),
    /not a supported image/,
  );
  assert.throws(
    () => decodeMarketplaceImage(gif, "toString"),
    /not a supported image/,
  );
  assert.throws(
    () => decodeMarketplaceImage(gif, undefined),
    /not a supported image/,
  );
});

test("rejects encoded and decoded images over the size cap", () => {
  const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64");
  assert.throws(
    () => decodeMarketplaceImage(oversized, "image/png"),
    /Invalid image data/,
  );
});
