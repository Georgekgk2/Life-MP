import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildFileModules,
  getMediaStorageStatus,
} from "../src/modules/marketplace/media-storage.js";

const R2_ENV = {
  NODE_ENV: "production",
  R2_ACCOUNT_ID: "account123",
  R2_ACCESS_KEY_ID: "test-access-key",
  R2_SECRET_ACCESS_KEY: "test-secret-key",
  R2_BUCKET_NAME: "test-bucket",
};

function providerOf(env: Record<string, string>) {
  return buildFileModules(env, "/srv/commerce")[0]?.options.providers[0];
}

describe("getMediaStorageStatus", () => {
  it("uses R2 in any environment once all four variables are set", () => {
    expect(getMediaStorageStatus(R2_ENV)).toEqual({
      enabled: true,
      backend: "r2",
    });
    expect(
      getMediaStorageStatus({ ...R2_ENV, NODE_ENV: "development" }).backend,
    ).toBe("r2");
  });

  it.each([
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
  ])("is disabled in production when %s is blank", (key) => {
    const env = { ...R2_ENV, [key]: "  " };

    expect(getMediaStorageStatus(env)).toEqual({
      enabled: false,
      backend: "none",
    });
    expect(buildFileModules(env)).toEqual([]);
  });

  it("is disabled instead of failing the boot on a malformed endpoint", () => {
    expect(
      getMediaStorageStatus({ ...R2_ENV, R2_ENDPOINT: "not a url" }).enabled,
    ).toBe(false);
    expect(
      getMediaStorageStatus({ ...R2_ENV, R2_ENDPOINT: "file:///etc" }).enabled,
    ).toBe(false);
  });

  it.each(["development", "test"])("falls back to local disk in %s", (env) => {
    expect(getMediaStorageStatus({ NODE_ENV: env })).toEqual({
      enabled: true,
      backend: "local",
    });
  });

  it("fails closed when NODE_ENV is not set", () => {
    expect(getMediaStorageStatus({})).toEqual({
      enabled: false,
      backend: "none",
    });
  });
});

describe("buildFileModules", () => {
  it("configures a private R2 bucket without ACL headers", () => {
    expect(providerOf(R2_ENV)).toMatchObject({
      resolve: "@medusajs/medusa/file-s3",
      options: {
        endpoint: "https://account123.r2.cloudflarestorage.com",
        region: "auto",
        bucket: "test-bucket",
        acl: false,
        prefix: "listings/",
      },
    });
  });

  it("lets R2_ENDPOINT override the endpoint", () => {
    expect(
      providerOf({ ...R2_ENV, R2_ENDPOINT: "http://127.0.0.1:9100" })?.options[
        "endpoint"
      ],
    ).toBe("http://127.0.0.1:9100");
  });

  it("keeps local files outside Medusa's public static directory", () => {
    const options = providerOf({ NODE_ENV: "test" })?.options;
    const publicDirectory = path.join("/srv/commerce", "static");

    for (const key of ["upload_dir", "private_upload_dir"]) {
      const directory = options?.[key] as string;
      expect(directory.startsWith("/srv/commerce/")).toBe(true);
      expect(directory.startsWith(publicDirectory)).toBe(false);
    }
  });
});
