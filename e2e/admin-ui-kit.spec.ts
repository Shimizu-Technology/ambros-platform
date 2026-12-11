import { expect, test, type Page } from "@playwright/test";

// Slice 1a acceptance, measured in a real browser: the Roles level labels are never clipped,
// "New role" stays on one line, every Roles and Staff target is 44px or more, dialogs close on
// Escape and return focus, and a mistyped invite email reads as a plain sentence.

const HARNESS = "/e2e-harness.html";

async function openSection(page: Page, section: "roles" | "staff", width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=${section}`);
  if (section === "roles") await page.getByTestId("role-checklist").waitFor();
  else await page.getByRole("button", { name: /^Open Synthetic Owner$/ }).waitFor();
}

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const roots = Array.from(document.querySelectorAll(selector));
    const out: string[] = [];
    for (const root of roots) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"]), [role="radio"], [role="tab"], [role="switch"]',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue; // not rendered
        if (box.height < 44 - 0.5 || box.width < 44 - 0.5) {
          out.push(
            `${node.tagName.toLowerCase()} "${node.getAttribute("aria-label") ?? node.textContent?.trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`,
          );
        }
      }
    }
    return out;
  }, scope);
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test.describe("Roles", () => {
  for (const width of [640, 768, 1024, 1280, 1440]) {
    test(`shows every None/View/Edit label in full at ${width}px`, async ({ page }) => {
      await openSection(page, "roles", width);
      const result = await page.evaluate(() => {
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>('[data-testid="permission-row"]'),
        );
        const problems: string[] = [];
        let segments = 0;
        for (const row of rows) {
          const rowBox = row.getBoundingClientRect();
          if (row.querySelector("select[data-segmented-select]")) {
            problems.push(`${row.textContent}: collapsed to a select`);
          }
          for (const radio of row.querySelectorAll<HTMLElement>('[role="radio"]')) {
            segments += 1;
            const box = radio.getBoundingClientRect();
            if (radio.scrollWidth > radio.clientWidth) {
              problems.push(
                `${radio.textContent} clipped (${radio.scrollWidth} > ${radio.clientWidth})`,
              );
            }
            if (box.right > rowBox.right + 0.5 || box.left < rowBox.left - 0.5) {
              problems.push(`${radio.textContent} outside its row`);
            }
            if (!["None", "View", "Edit"].includes(radio.textContent ?? "")) {
              problems.push(`unexpected label ${radio.textContent}`);
            }
          }
        }
        return { rows: rows.length, segments, problems };
      });
      expect(result.rows).toBe(25);
      expect(result.segments).toBeGreaterThan(40);
      expect(result.problems).toEqual([]);
    });
  }

  test("at 390px each level control shows None/View/Edit in full or becomes a clean select", async ({
    page,
  }) => {
    await openSection(page, "roles", 390);
    const result = await page.evaluate(() => {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="permission-row"]'),
      );
      const problems: string[] = [];
      for (const row of rows) {
        const rowBox = row.getBoundingClientRect();
        const select = row.querySelector<HTMLSelectElement>("select[data-segmented-select]");
        const radios = Array.from(row.querySelectorAll<HTMLElement>('[role="radio"]'));
        if (select) {
          const options = Array.from(select.options).map((o) => o.textContent);
          if (radios.length > 0)
            problems.push(`${row.textContent}: select and segments both shown`);
          if (!options.every((o) => ["None", "View", "Edit"].includes(o ?? "")))
            problems.push(`${row.textContent}: select options ${options.join("/")}`);
          const box = select.getBoundingClientRect();
          if (box.right > rowBox.right + 0.5 || box.height < 44 - 0.5)
            problems.push(`${row.textContent}: select outside row or under 44px`);
          continue;
        }
        if (radios.length === 0) problems.push(`${row.textContent}: no control`);
        for (const radio of radios) {
          const box = radio.getBoundingClientRect();
          if (radio.scrollWidth > radio.clientWidth)
            problems.push(
              `${radio.textContent} clipped (${radio.scrollWidth} > ${radio.clientWidth})`,
            );
          if (box.right > rowBox.right + 0.5 || box.left < rowBox.left - 0.5)
            problems.push(`${radio.textContent} outside its row`);
        }
      }
      return { rows: rows.length, problems };
    });
    expect(result.rows).toBe(25);
    expect(result.problems).toEqual([]);
  });

  for (const width of [390, 640, 1024, 1440]) {
    test(`keeps "New role" on one line at ${width}px`, async ({ page }) => {
      await openSection(page, "roles", width);
      const button = page.getByRole("button", { name: "New role" });
      const metrics = await button.evaluate((node) => {
        const lineHeight = parseFloat(getComputedStyle(node).lineHeight);
        const label = Array.from(node.childNodes).find(
          (child) => child.nodeType === Node.TEXT_NODE,
        );
        const range = document.createRange();
        range.selectNodeContents(label!);
        return {
          lines: range.getClientRects().length,
          lineHeight,
          height: node.getBoundingClientRect().height,
          clipped: node.scrollWidth > node.clientWidth,
        };
      });
      expect(metrics.lines).toBe(1);
      expect(metrics.clipped).toBe(false);
      expect(metrics.height).toBeGreaterThanOrEqual(44);
      expect(metrics.height).toBeLessThan(52);
    });
  }

  for (const width of [390, 1280]) {
    test(`has 44px targets and no sideways scroll at ${width}px`, async ({ page }) => {
      await openSection(page, "roles", width);
      expect(await undersized(page, "main")).toEqual([]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      await page.getByRole("button", { name: "Preview" }).click();
      const dialog = page.getByRole("dialog", { name: /^Preview:/ });
      await expect(dialog).toBeVisible();
      expect(await undersized(page, '[role="dialog"]')).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("button", { name: "Preview" })).toBeFocused();
    });
  }

  test("asks before dropping unsaved edits when switching roles", async ({ page }) => {
    await openSection(page, "roles", 1280);
    await page.getByRole("radio", { name: "Brands and brand categories: View" }).click();
    await page.getByRole("tab", { name: /Island manager/ }).click();
    const prompt = page.getByRole("alertdialog", { name: "Leave without saving?" });
    await expect(prompt).toBeVisible();
    await expect(prompt.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(prompt).toBeHidden();
    await expect(page.getByRole("tab", { name: /Ambros site editor/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

test.describe("Staff", () => {
  for (const width of [390, 1280]) {
    test(`has 44px targets in the list, security panel and both dialogs at ${width}px`, async ({
      page,
    }) => {
      await openSection(page, "staff", width);
      expect(await undersized(page, "main")).toEqual([]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      const row = page.getByRole("button", { name: "Open Synthetic Marketer With A Long Name" });
      await row.focus();
      await page.keyboard.press("Enter");
      const person = page.getByRole("dialog", {
        name: "Person: Synthetic Marketer With A Long Name",
      });
      await expect(person).toBeVisible();
      expect(await undersized(page, '[role="dialog"]')).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(person).toBeHidden();
      await expect(row).toBeFocused();

      // From the keyboard, like the row above: Safari doesn't focus a button on click, so focus
      // return is a keyboard promise.
      const invite = page.getByRole("button", { name: "Invite staff" });
      await invite.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Invite a staff member" });
      await expect(dialog).toBeVisible();
      expect(await undersized(page, '[role="dialog"]')).toEqual([]);
      // "Where can they work?": every label in full (or a select when there is no room), and
      // the unavailable choice says why.
      const where = await dialog.evaluate((root) => {
        const radios = Array.from(root.querySelectorAll<HTMLElement>('[role="radio"]'));
        return {
          labels: radios.map((r) => r.textContent),
          clipped: radios.filter((r) => r.scrollWidth > r.clientWidth).map((r) => r.textContent),
          select: Boolean(root.querySelector("select[data-segmented-select]")),
        };
      });
      if (!where.select) {
        expect(where.labels).toEqual(["Everywhere", "One island", "One pickup store"]);
        expect(where.clipped).toEqual([]);
      }
      await expect(dialog.getByTestId("segment-reasons")).toHaveText(
        "One pickup store: No pickup stores set up yet.",
      );
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(invite).toBeFocused();
    });
  }

  test("turns Clerk's 422 is invalid into a plain sentence", async ({ page }) => {
    await openSection(page, "staff", 1280);
    await page.getByRole("button", { name: "Invite staff" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite a staff member" });
    await dialog.getByLabel("Full name").fill("Synthetic Typo");
    await dialog.getByLabel("Work email").fill("typo@exmaple.test");
    await dialog.getByRole("button", { name: "Send invite" }).click();
    await expect(
      dialog.getByText("That email address doesn't look right. Check it for typos."),
    ).toBeVisible();
    await expect(dialog).not.toContainText(/Clerk|HTTP|422|502|status/);
  });
});
