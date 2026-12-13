import { expect, type Page } from "@playwright/test";

/** Widths around every header breakpoint, incl. the 768–799 px wrap zone. */
export const headerGeometryWidths = [
  320, 375, 728, 760, 768, 780, 799, 800, 1024, 1280, 1366, 1440,
] as const;

async function headerGeometry(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector(".site-header");
    if (!header) throw new Error("site header missing");
    const probe = document.createElement("div");
    probe.style.height = "var(--header-height)";
    document.body.append(probe);
    const headerHeightVar = probe.getBoundingClientRect().height;
    probe.className = "showcase-inquiry__feedback";
    const feedbackMargin = parseFloat(getComputedStyle(probe).scrollMarginTop);
    probe.remove();
    const rows = new Set(
      [...document.querySelectorAll(".site-navigation__link")]
        .filter((link) => link.getClientRects().length > 0)
        .map((link) => Math.round(link.getBoundingClientRect().top)),
    ).size;
    return {
      height: header.getBoundingClientRect().height,
      headerHeightVar,
      feedbackMargin,
      rows,
    };
  });
}

/**
 * The sticky header must stay on one row and match --header-height, so
 * scroll offsets built on the variable keep content clear of the header.
 */
export async function expectHeaderGeometry(page: Page, name: string) {
  for (const width of headerGeometryWidths) {
    await page.setViewportSize({ width, height: 800 });
    const geometry = await headerGeometry(page);
    const context = `${name} at ${width}px: ${JSON.stringify(geometry)}`;
    expect(geometry.rows, context).toBeLessThanOrEqual(1);
    expect(
      Math.abs(geometry.height - geometry.headerHeightVar),
      context,
    ).toBeLessThanOrEqual(0.5);
    expect(geometry.feedbackMargin, context).toBeGreaterThanOrEqual(
      geometry.height + 8,
    );
  }
}
