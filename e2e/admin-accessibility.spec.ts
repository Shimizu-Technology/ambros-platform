import { expect, test, type Locator } from "@playwright/test";

async function boundaryContrast(field: Locator) {
  return field.evaluate((node) => {
    // Resolve CSS colors (including OKLCH) to sRGB before comparing luminance.
    const context = document.createElement("canvas").getContext("2d")!;
    function luminance(color: string) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (byte) => {
        const c = byte / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const style = getComputedStyle(node);
    return (luminance(style.backgroundColor) + 0.05) / (luminance(style.borderColor) + 0.05);
  });
}

for (const width of [390, 1280]) {
  test(`Roles keeps keyboard focus clear of wrapped actions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/e2e-harness.html?section=roles");
    const list = page.getByTestId("role-checklist");
    const save = page.getByRole("button", { name: "Save role" });
    const footer = save.locator("..");
    const initial = await footer.evaluate((node) => node.offsetHeight);
    await list.getByRole("radio", { name: "Brands and brand categories: View" }).click();
    const note = page.getByTestId("unsaved-note");
    // Exercise a second row even where the desktop has room for both items.
    await note.evaluate((node) => (node.style.flexBasis = "100%"));
    await expect.poll(() => footer.evaluate((node) => node.offsetHeight)).toBeGreaterThan(initial);
    const stops = list.locator('button[tabindex="0"], select');
    await stops.first().focus();
    const count = await stops.count();
    expect(count).toBeGreaterThan(3);
    for (let i = 0; i < count; i++) {
      if (i) await page.keyboard.press("Tab");
      await expect(stops.nth(i)).toBeFocused();
      const clear = await footer.evaluate(async (node) => {
        const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        let previous;
        do {
          previous = window.scrollY;
          await frame();
          await frame();
        } while (previous !== window.scrollY);
        const rect = document.activeElement!.getBoundingClientRect();
        const header = document.querySelector("header.sticky")?.getBoundingClientRect();
        return (
          rect.top >= (header?.bottom ?? 0) &&
          rect.bottom <= Math.min(innerHeight, node.getBoundingClientRect().top)
        );
      });
      expect(clear, `permission ${i + 1}`).toBe(true);
    }
  });

  test(`Brands fields and actions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/e2e-harness.html?section=brands");
    const edit = page.getByRole("button", { name: "Edit", exact: true }).nth(1);
    const form = page.getByTestId(/^inline-edit-brand-form-/);
    await edit.click();
    const close = form.getByRole("button", { name: "Close brand form" });
    const cancel = form.getByRole("button", { name: "Cancel", exact: true });
    const save = form.getByRole("button", { name: "Save Changes" });
    await expect(close).toBeVisible();
    const fields = form
      .locator("label > :is(input:not([type=checkbox]), select, textarea)")
      .filter({ visible: true });
    expect(await fields.count()).toBeGreaterThanOrEqual(5);
    for (const field of await fields.all()) {
      expect(await boundaryContrast(field)).toBeGreaterThanOrEqual(3);
      expect(await field.evaluate((node) => node.offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    for (const button of [close, cancel, save]) {
      expect(
        await button.evaluate((node) => Math.min(node.offsetHeight, node.offsetWidth)),
      ).toBeGreaterThanOrEqual(44);
    }
    const required = form.locator("input[required]").first();
    await required.focus();
    expect(await boundaryContrast(required)).toBeGreaterThanOrEqual(3);
    await required.fill("");
    await required.blur();
    expect(await boundaryContrast(required)).toBeGreaterThanOrEqual(3);
    await required.evaluate((node: HTMLInputElement) => (node.disabled = true));
    expect(await boundaryContrast(required)).toBeGreaterThanOrEqual(3);
    await close.click();
    await expect(edit).toBeFocused();
    await edit.click();
    await cancel.click();
    await expect(edit).toBeFocused();
  });
}

test("Staff email wraps in the list and detail with increased spacing at 320px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/e2e-harness.html?section=staff");
  await page.addStyleTag({
    content:
      "* { line-height:1.5 !important; letter-spacing:.12em !important; word-spacing:.16em !important } p { margin-bottom:2em !important }",
  });
  const email = "marketing.team.lead@example.test";
  async function checkAddress(scope: Locator) {
    const address = scope.getByText(email, { exact: true });
    await expect(address).toBeVisible();
    expect(
      await address.evaluate(
        (node) =>
          node.scrollWidth <= node.clientWidth &&
          node.scrollHeight <= node.clientHeight &&
          node.getBoundingClientRect().right <= innerWidth,
      ),
    ).toBe(true);
  }
  await checkAddress(page.getByRole("main"));
  await page.getByRole("button", { name: /Open Synthetic Marketer/ }).click();
  await checkAddress(page.getByRole("dialog"));
});
