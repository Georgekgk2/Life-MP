import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  createSemaphore,
  detectListingImageFormat,
  forgetResizedImages,
  getResizedImage,
  parsePublicImageWidth,
  processListingImage,
} from "../src/modules/marketplace/listing-media-image.js";

function solidImage(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: "#336699" },
  });
}

describe("detectListingImageFormat", () => {
  it("recognizes the supported formats by magic bytes", async () => {
    const image = solidImage(8, 8);

    expect(
      detectListingImageFormat(await image.clone().jpeg().toBuffer()),
    ).toBe("jpeg");
    expect(detectListingImageFormat(await image.clone().png().toBuffer())).toBe(
      "png",
    );
    expect(
      detectListingImageFormat(await image.clone().webp().toBuffer()),
    ).toBe("webp");
  });

  it.each([
    ["empty input", Buffer.alloc(0)],
    ["GIF", Buffer.from("GIF89a-------------")],
    ["SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["HTML", Buffer.from("<!doctype html><script>1</script>")],
    ["WAV in a RIFF container", Buffer.from("RIFF\0\0\0\0WAVEfmt ")],
  ])("rejects %s", (_name, bytes) => {
    expect(detectListingImageFormat(bytes)).toBeNull();
  });
});

describe("processListingImage", () => {
  it("applies the EXIF orientation and strips all metadata, including GPS", async () => {
    const source = await solidImage(60, 40)
      .jpeg()
      .withExif({
        IFD0: { Copyright: "SecretAuthor" },
        IFD3: {
          GPSLatitudeRef: "N",
          GPSLatitude: "50/1 27/1 0/1",
          GPSLongitudeRef: "E",
          GPSLongitude: "30/1 31/1 0/1",
        },
      })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const sourceMetadata = await sharp(source).metadata();
    expect(sourceMetadata.orientation).toBe(6);
    expect(sourceMetadata.exif).toBeDefined();

    const result = await processListingImage(source);
    const metadata = await sharp(result.data).metadata();

    expect(result).toMatchObject({
      mimeType: "image/webp",
      width: 40,
      height: 60,
      sizeBytes: result.data.length,
    });
    expect(metadata).toMatchObject({ format: "webp", width: 40, height: 60 });
    for (const key of ["exif", "xmp", "icc", "iptc", "orientation"] as const) {
      expect(metadata[key]).toBeUndefined();
    }
    expect(result.data.includes("EXIF")).toBe(false);
    expect(result.data.includes("SecretAuthor")).toBe(false);
  });

  it("keeps GPS out even when the source really carries a GPS directory", async () => {
    const source = await solidImage(20, 20)
      .jpeg()
      .withExif({
        IFD0: { Copyright: "SecretAuthor" },
        IFD3: { GPSLatitudeRef: "N", GPSLatitude: "50/1 27/1 0/1" },
      })
      .toBuffer();
    // 0x8825 is the IFD0 pointer to the GPS directory.
    const exif = (await sharp(source).metadata()).exif as Buffer;
    const hasGpsPointer =
      exif.includes(Buffer.from([0x88, 0x25])) ||
      exif.includes(Buffer.from([0x25, 0x88]));
    expect(hasGpsPointer).toBe(true);

    const { data } = await processListingImage(source);
    expect((await sharp(data).metadata()).exif).toBeUndefined();
  });

  it("fits large photos into 1600x1600 and never enlarges small ones", async () => {
    const large = await solidImage(3200, 800).png().toBuffer();
    const small = await solidImage(30, 20).png().toBuffer();

    expect(await processListingImage(large)).toMatchObject({
      width: 1600,
      height: 400,
    });
    expect(await processListingImage(small)).toMatchObject({
      width: 30,
      height: 20,
    });
  });

  it("flattens an animated WebP to its first frame", async () => {
    const frames = await sharp(
      await Promise.all(
        ["#ff0000", "#00ff00"].map((background) =>
          sharp({ create: { width: 16, height: 16, channels: 3, background } })
            .png()
            .toBuffer(),
        ),
      ),
      { join: { animated: true } },
    )
      .webp({ loop: 0, delay: [100, 100] })
      .toBuffer();
    expect((await sharp(frames).metadata()).pages).toBe(2);

    const { data, height } = await processListingImage(frames);
    expect(height).toBe(16);
    expect((await sharp(data).metadata()).pages ?? 1).toBe(1);
  });

  it("rejects unsupported bytes with 415", async () => {
    await expect(
      processListingImage(Buffer.from("GIF89a-------------")),
    ).rejects.toMatchObject({ status: 415 });
  });

  it("rejects a truncated image with 400", async () => {
    const jpeg = await solidImage(400, 400).jpeg().toBuffer();

    await expect(
      processListingImage(jpeg.subarray(0, jpeg.length / 2)),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      processListingImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects images above 40 megapixels with 413", async () => {
    const bomb = await solidImage(8001, 5000)
      .png({ compressionLevel: 9 })
      .toBuffer();

    await expect(processListingImage(bomb)).rejects.toMatchObject({
      status: 413,
    });
  });
});

describe("createSemaphore", () => {
  it("never runs more tasks than the limit and survives failures", async () => {
    const run = createSemaphore(1);
    let active = 0;
    let peak = 0;

    const results = await Promise.allSettled(
      [0, 1, 2, 3, 4].map((index) =>
        run(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 2));
          active -= 1;
          if (index === 1) throw new Error("boom");
          return index;
        }),
      ),
    );

    expect(peak).toBe(1);
    expect(results.map(({ status }) => status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
    await expect(run(async () => "done")).resolves.toBe("done");
  });
});

describe("resized public photos", () => {
  it("accepts only the listed widths", () => {
    expect(parsePublicImageWidth("480")).toBe(480);
    for (const value of [undefined, "", "481", "0480", "-1", ["480", "640"]]) {
      expect(parsePublicImageWidth(value)).toBeNull();
    }
  });

  it("shrinks a wide photo and never enlarges a small one", async () => {
    const wide = await solidImage(1600, 800).webp().toBuffer();
    const small = await solidImage(100, 50).png().toBuffer();
    const resized = await getResizedImage("wide", 480, async () => wide);
    const kept = await getResizedImage("small", 480, async () => small);

    expect(await sharp(resized).metadata()).toMatchObject({
      format: "webp",
      width: 480,
      height: 240,
    });
    expect(await sharp(kept).metadata()).toMatchObject({ width: 100 });
  });

  it("reads the original once per width until the photo is deleted", async () => {
    const original = await solidImage(800, 800).webp().toBuffer();
    let reads = 0;
    const read = async () => {
      reads += 1;
      return original;
    };

    await Promise.all([
      getResizedImage("cached", 160, read),
      getResizedImage("cached", 160, read),
    ]);
    await getResizedImage("cached", 160, read);
    expect(reads).toBe(1);

    await getResizedImage("cached", 480, read);
    expect(reads).toBe(2);

    forgetResizedImages("cached");
    await getResizedImage("cached", 160, read);
    expect(reads).toBe(3);
  });

  it("does not cache a photo deleted while it is being resized", async () => {
    const original = await solidImage(800, 800).webp().toBuffer();
    let reads = 0;
    const read = async () => {
      reads += 1;
      return original;
    };

    const running = getResizedImage("deleted", 160, read);
    forgetResizedImages("deleted");
    await expect(running).resolves.toBeInstanceOf(Buffer);
    await getResizedImage("deleted", 160, read);
    expect(reads).toBe(2);
  });

  it("does not cache a failed read", async () => {
    await expect(
      getResizedImage("flaky", 480, async () => {
        throw new Error("storage is down");
      }),
    ).rejects.toThrow("storage is down");
    const original = await solidImage(600, 600).webp().toBuffer();
    await expect(
      getResizedImage("flaky", 480, async () => original),
    ).resolves.toBeInstanceOf(Buffer);
  });
});
