import path from "node:path";

type MediaStorageEnv = Readonly<Record<string, string | undefined>>;

export type MediaStorageStatus = {
  enabled: boolean;
  backend: "r2" | "local" | "none";
};

/**
 * Medusa serves `<cwd>/static` publicly, so local development uploads must
 * live outside of it. The directory is git-ignored.
 */
export const LOCAL_MEDIA_DIRECTORY = ".local-media";

type R2Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

function readEnv(env: MediaStorageEnv, key: string): string | null {
  return env[key]?.trim() || null;
}

function isHttpUrl(value: string): boolean {
  return URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);
}

/** Returns `null` (feature off) instead of throwing, so boot never fails. */
function resolveR2Config(env: MediaStorageEnv): R2Config | null {
  const accountId = readEnv(env, "R2_ACCOUNT_ID");
  const accessKeyId = readEnv(env, "R2_ACCESS_KEY_ID");
  const secretAccessKey = readEnv(env, "R2_SECRET_ACCESS_KEY");
  const bucket = readEnv(env, "R2_BUCKET_NAME");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }

  const endpoint =
    readEnv(env, "R2_ENDPOINT") ??
    `https://${accountId}.r2.cloudflarestorage.com`;
  if (!isHttpUrl(endpoint)) return null;

  return { endpoint, accessKeyId, secretAccessKey, bucket };
}

export function getMediaStorageStatus(
  env: MediaStorageEnv = process.env,
): MediaStorageStatus {
  if (resolveR2Config(env)) {
    return { enabled: true, backend: "r2" };
  }
  if (env["NODE_ENV"] === "development" || env["NODE_ENV"] === "test") {
    return { enabled: true, backend: "local" };
  }
  return { enabled: false, backend: "none" };
}

function fileModule(provider: {
  resolve: string;
  id: string;
  options: Record<string, unknown>;
}) {
  return {
    resolve: "@medusajs/medusa/file",
    options: { providers: [provider] },
  };
}

/**
 * Medusa File Module entries for `medusa-config.ts`. Empty when storage is not
 * configured: Medusa then keeps its built-in default provider, which the
 * listing media routes refuse to use (503 `media_storage_unavailable`).
 */
export function buildFileModules(
  env: MediaStorageEnv = process.env,
  baseDirectory: string = process.cwd(),
) {
  const r2 = resolveR2Config(env);
  if (r2) {
    return [
      fileModule({
        resolve: "@medusajs/medusa/file-s3",
        id: "r2",
        options: {
          endpoint: r2.endpoint,
          region: "auto",
          bucket: r2.bucket,
          access_key_id: r2.accessKeyId,
          secret_access_key: r2.secretAccessKey,
          // R2 has no object ACLs; `false` omits the header entirely.
          acl: false,
          prefix: "listings/",
          cache_control: "private, max-age=3600",
          // The bucket is private and this URL is never exposed.
          file_url: "https://media.invalid",
          additional_client_config: {
            forcePathStyle: true,
            requestChecksumCalculation: "WHEN_REQUIRED",
            responseChecksumValidation: "WHEN_REQUIRED",
            maxAttempts: 3,
            requestHandler: {
              connectionTimeout: 5_000,
              requestTimeout: 20_000,
              throwOnRequestTimeout: true,
            },
          },
        },
      }),
    ];
  }

  if (getMediaStorageStatus(env).backend === "local") {
    const directory = path.join(baseDirectory, LOCAL_MEDIA_DIRECTORY);
    return [
      fileModule({
        resolve: "@medusajs/medusa/file-local",
        id: "local",
        options: { upload_dir: directory, private_upload_dir: directory },
      }),
    ];
  }

  return [];
}
