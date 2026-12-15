import { defineConfig, loadEnv } from "@medusajs/framework/utils";
import { buildFileModules } from "./src/modules/marketplace/media-storage.js";
import {
  reactRouterJsonEsbuildShim,
  reactRouterJsonShim,
} from "./admin-vite.js";
import { resendNotificationModules } from "./src/modules/resend-notification/config.js";
import { liqpayPaymentModules } from "./src/modules/liqpay-payment/config.js";

export const MARKETPLACE_MODULE = "marketplace";

loadEnv(process.env["NODE_ENV"] || "development", process.cwd());

const isProduction = process.env["NODE_ENV"] === "production";

function getRequiredEnv(key: string, defaultValue?: string): string {
  const value = process.env[key] || defaultValue;
  if (!value) {
    throw new Error(
      `[medusa-config] Missing required environment variable: ${key}`,
    );
  }
  if (isProduction) {
    const forbiddenSentinels = [
      "supersecret",
      "secret",
      "change-me",
      "local_jwt_secret",
      "local_cookie_secret",
    ];
    if (forbiddenSentinels.some((s) => value.toLowerCase().includes(s))) {
      throw new Error(
        `[medusa-config] Production mode rejects local sentinel value for ${key}`,
      );
    }
  }
  return value;
}

export default defineConfig({
  projectConfig: {
    databaseUrl: getRequiredEnv(
      "DATABASE_URL",
      "postgresql://life_medusa_dev:life_medusa_dev_password@127.0.0.1:54329/life_medusa_dev",
    ),
    databaseDriverOptions: {
      connection: {
        ssl: false,
      },
    },
    redisUrl: getRequiredEnv("REDIS_URL", "redis://127.0.0.1:56379"),
    http: {
      jwtSecret: getRequiredEnv(
        "JWT_SECRET",
        "local_jwt_secret_change_me_in_production",
      ),
      cookieSecret: getRequiredEnv(
        "COOKIE_SECRET",
        "local_cookie_secret_change_me_in_production",
      ),
      storeCors:
        process.env["STORE_CORS"] ||
        "http://localhost:3000,http://127.0.0.1:3100",
      adminCors:
        process.env["ADMIN_CORS"] ||
        "http://localhost:7001,http://127.0.0.1:7001",
      authCors:
        process.env["AUTH_CORS"] ||
        "http://localhost:3000,http://127.0.0.1:3100,http://127.0.0.1:7001",
    },
  },
  admin: {
    disable:
      process.env["MEDUSA_DISABLE_ADMIN"] === "true" ||
      process.env["DISABLE_MEDUSA_ADMIN"] === "true",
    vite: (config) => ({
      ...config,
      plugins: [...(config.plugins ?? []), reactRouterJsonShim()],
      // esbuild 0.28 (pinned globally in pnpm-workspace.yaml) refuses to lower
      // nested object-rest destructuring (e.g. dashboard's
      // `({ field: { onChange, value, ...field } })`) to Vite 6's default
      // build targets (chrome87/edge88/es2020/firefox78/safari14):
      // "Transforming destructuring ... is not supported yet" from
      // vite:esbuild-transpile. Raise the target to es2022 so that syntax
      // stays native; this keeps vite on the same esbuild 0.28.2 as the rest
      // of the workspace instead of the Trivy-flagged vite>esbuild 0.25.12.
      build: {
        ...config.build,
        target: "es2022",
      },
      esbuild: {
        ...config.esbuild,
        target: "es2022",
      },
      optimizeDeps: {
        ...config.optimizeDeps,
        esbuildOptions: {
          ...config.optimizeDeps?.esbuildOptions,
          target: "es2022",
          plugins: [
            ...(config.optimizeDeps?.esbuildOptions?.plugins ?? []),
            reactRouterJsonEsbuildShim(),
          ],
        },
      },
    }),
  },
  modules: [
    {
      resolve: "./src/modules/marketplace",
    },
    ...buildFileModules(),
    ...resendNotificationModules(),
    ...liqpayPaymentModules(),
  ],
});
