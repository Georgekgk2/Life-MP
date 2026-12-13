import { createRequire } from "node:module";
import { dirname } from "node:path";

/**
 * @medusajs/dashboard 2.18 is compiled against react-router-dom 6, which
 * exports `json()` and `defer()`. The workspace pins react-router(-dom) to 7.x (security
 * overrides in pnpm-workspace.yaml), which removed them. This Vite plugin
 * re-exports react-router-dom 7 and restores `json()` and `defer()` (identity, as in the v7 migration guide) for the dashboard,
 * so `medusa build --admin-only` can bundle. Remove it once the dashboard
 * targets react-router 7.
 */
const SHIM_ID = "\0life:react-router-dom-json-shim";

function shimSource(realPath: string): string {
  return [
    `export * from ${JSON.stringify(realPath)};`,
    `export const json = (data, init) =>`,
    `  Response.json(data, typeof init === "number" ? { status: init } : init);`,
    `export const defer = (data) => data;`,
  ].join("\n");
}

/** esbuild twin of the plugin, used by Vite's dev-server dependency pre-bundling. */
export function reactRouterJsonEsbuildShim() {
  const require = createRequire(import.meta.url);
  const realPath = require.resolve("react-router-dom");
  return {
    name: "life:react-router-dom-json-shim",
    setup(build: {
      onResolve: (
        o: { filter: RegExp },
        cb: (a: {
          importer: string;
        }) => { path: string; namespace: string } | undefined,
      ) => void;
      onLoad: (
        o: { filter: RegExp; namespace: string },
        cb: () => { contents: string; loader: "js"; resolveDir: string },
      ) => void;
    }) {
      build.onResolve({ filter: /^react-router-dom$/ }, (args) =>
        args.importer.includes("@medusajs/dashboard")
          ? { path: "react-router-dom", namespace: "life-rr-shim" }
          : undefined,
      );
      build.onLoad({ filter: /.*/, namespace: "life-rr-shim" }, () => ({
        contents: shimSource(realPath),
        loader: "js",
        resolveDir: dirname(realPath),
      }));
    },
  };
}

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
      return shimSource(realPath);
    },
  };
}
