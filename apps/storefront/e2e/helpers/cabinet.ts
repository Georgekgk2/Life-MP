import { expect, type Page } from "@playwright/test";

/** Opens a cabinet section through the navigation. */
export async function openCabinetSection(
  page: Page,
  name: "Сьогодні" | "Позиції" | "Звернення" | "Профіль",
) {
  const link = page
    .getByRole("navigation", { name: "Розділи кабінету" })
    .getByRole("link", { name });
  await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
}
