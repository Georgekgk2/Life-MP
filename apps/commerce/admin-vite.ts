import { createRequire } from "node:module";

/**
 * @medusajs/dashboard 2.18 is compiled against react-router-dom 6, which
 * exports `json()` and `defer()`. The workspace pins react-router(-dom) to 7.x (security
 * overrides in pnpm-workspace.yaml), which removed them. This Vite plugin
 * re-exports react-router-dom 7 and restores `json()` and `defer()` (identity, as in the v7 migration guide) for the dashboard,
 * so `medusa build --admin-only` can bundle. Remove it once the dashboard
 * targets react-router 7.
 */
const SHIM_ID = "\0life:react-router-dom-json-shim";

export function reactRouterJsonShim() {
  const require = createRequire(import.meta.url);
  const realPath = require.resolve("react-router-dom");
  return {
    name: "life:react-router-dom-json-shim",
    enforce: "pre" as const,
    resolveId(source: string, importer?: string) {
      if (
        source === "react-router-dom" &&
        importer &&
        importer.includes("@medusajs/dashboard")
      ) {
        return SHIM_ID;
      }
      return null;
    },
    load(id: string) {
      if (id !== SHIM_ID) {
        return null;
      }
      return [
        `export * from ${JSON.stringify(realPath)};`,
        `export const json = (data, init) =>`,
        `  Response.json(data, typeof init === "number" ? { status: init } : init);`,
        `export const defer = (data) => data;`,
      ].join("\n");
    },
  };
}
