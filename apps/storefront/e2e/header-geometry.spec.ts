import { test } from "@playwright/test";
import { expectHeaderGeometry } from "./helpers/header-geometry";

// Demo storefront on the default project baseURL; the showcase header is
// covered in beta-buyer.spec.ts against the showcase server.
test("demo header stays one row and matches --header-height", async ({
  page,
}) => {
  await page.goto("/catalog");
  await expectHeaderGeometry(page, "demo");
});
