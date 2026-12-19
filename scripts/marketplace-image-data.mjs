export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);

export function decodeMarketplaceImage(base64Data, mimeType) {
  if (
    typeof base64Data !== "string" ||
    base64Data.length === 0 ||
    base64Data.length > MAX_BASE64_LENGTH
  ) {
    throw new Error("Invalid image data in candidate response");
  }

  const buffer = Buffer.from(base64Data, "base64");
  if (
    buffer.toString("base64") !== base64Data ||
    buffer.length > MAX_IMAGE_BYTES
  ) {
    throw new Error("Invalid image data in candidate response");
  }

  const formats = {
    "image/jpeg":
      buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
    "image/png": buffer
      .subarray(0, 8)
      .equals(Buffer.from("89504e470d0a1a0a", "hex")),
    "image/webp":
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP",
  };
  if (
    typeof mimeType !== "string" ||
    !Object.hasOwn(formats, mimeType) ||
    formats[mimeType] !== true
  ) {
    throw new Error("Candidate response is not a supported image");
  }

  return buffer;
}
