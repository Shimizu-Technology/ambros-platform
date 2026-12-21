import { expect, test, type Page } from "@playwright/test";

// p2.07 acceptance in a real browser, on a 390px phone (and a 1280px desktop for layout): the
// Rewards pickup desk finds a pickup by phone number (never shown) or code, keeps "Mark collected"
// off until the 21+ ID check is ticked, hands the item over, and marks no-shows behind a
// confirmation (with a warning before the pickup time ends). Every target is 44px or more and
// nothing scrolls sideways.

const HARNESS = "/e2e-harness.html";
// The harness member's reserved demo number (555-01xx), built at runtime like the fixture.
const MEMBER_PHONE = `(671) 555-${["01", "42"].join("")}`;

async function openDesk(page: Page, width: number, signIn?: "pickup") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_pickup${signIn ? `&as=${signIn}` : ""}`);
  await page.getByTestId("rewards-pickup-view").waitFor();
}

async function pickStoreA(page: Page) {
  await page
    .getByLabel("Which store are you at?")
    .selectOption({ label: "Synthetic Store A (Tamuning)" });
  await expect(page.getByRole("heading", { name: "Today at Synthetic Store A" })).toBeVisible();
}

async function search(page: Page, text: string) {
  await page.getByLabel("Pickup code or phone number").fill(text);
  await page.getByRole("button", { name: "Find pickup" }).click();
}

const requests = (page: Page) =>
  page.evaluate(() => window.__ambrosHarness!.pickupRequests.map((r) => ({ ...r })));

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"]):not([type="checkbox"]), label:has(input[type="checkbox"])',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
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

for (const width of [390, 1280]) {
  test(`pickup desk layout at ${width}px: 44px targets and no sideways scroll`, async ({
    page,
  }) => {
    await openDesk(page, width);
    await pickStoreA(page);
    await search(page, "CG-HAT234");
    await expect(page.getByTestId("pickup-card")).toBeVisible();
    expect(await undersized(page, "main")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

    // Ticking the ID check enables the button without moving or resizing anything (UI-07).
    const card = page.getByTestId("pickup-card");
    const noShow = card.getByRole("button", { name: "No-show" });
    const collect = card.getByRole("button", { name: "Mark collected" });
    const today = page.getByRole("heading", { name: /^Today at / });
    // The whole card on screen first (the photo and badges make it taller on a phone), so the
    // click below can't scroll the page and every "before" is measured where it will stay. The
    // photo box has a fixed size and the badge line is always there, so nothing loads in late.
    await noShow.scrollIntoViewIfNeeded();
    await expect(card.getByTestId("pickup-photo")).toHaveCSS(
      "height",
      width < 640 ? "64px" : "96px",
    );
    const cardBefore = (await card.boundingBox())!;
    const noShowBefore = (await noShow.boundingBox())!;
    const collectBefore = (await collect.boundingBox())!;
    const todayBefore = (await today.boundingBox())!;
    await card.getByText("I checked a photo ID and they are 21 or older").click();
    await expect(collect).toBeEnabled();
    const cardAfter = (await card.boundingBox())!;
    const noShowAfter = (await noShow.boundingBox())!;
    const collectAfter = (await collect.boundingBox())!;
    expect(cardAfter.height).toBe(cardBefore.height);
    expect([noShowAfter.x, noShowAfter.y, noShowAfter.width, noShowAfter.height]).toEqual([
      noShowBefore.x,
      noShowBefore.y,
      noShowBefore.width,
      noShowBefore.height,
    ]);
    expect([collectAfter.x, collectAfter.y, collectAfter.width, collectAfter.height]).toEqual([
      collectBefore.x,
      collectBefore.y,
      collectBefore.width,
      collectBefore.height,
    ]);
    expect((await today.boundingBox())!.y).toBe(todayBefore.y);
  });
}

test.describe("Rewards pickup desk at 390px", () => {
  test("looks a member up by phone without showing it, checks ID, and hands the item over", async ({
    page,
  }) => {
    await openDesk(page, 390);
    await pickStoreA(page);
    await search(page, MEMBER_PHONE);

    const card = page.getByTestId("pickup-card");
    await expect(card).toContainText("CG-HAT234");
    await expect(card).toContainText("Synthetic Trucker Hat");
    await expect(card).toContainText("CGR-•••••Q7Z");
    // The number is cleared from the box and never shown anywhere.
    await expect(page.getByLabel("Pickup code or phone number")).toHaveValue("");
    await expect(page.locator("body")).not.toContainText("555");

    const collect = card.getByRole("button", { name: "Mark collected" });
    await expect(collect).toBeDisabled();
    await expect(card.getByText("Tick the ID check first.")).toBeVisible();
    await expect(collect).toHaveAttribute("aria-describedby", /id-hint/);
    await card.getByText("I checked a photo ID and they are 21 or older").click();
    await expect(collect).toBeEnabled();
    await collect.click();

    await expect(card).toContainText(/Collected at \d{1,2}:\d{2} [AP]M by Synthetic Owner\./);
    await expect(card).not.toContainText("Already collected");
    await expect(card.getByRole("button", { name: "Mark collected" })).toHaveCount(0);
    const sent = await requests(page);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ action: "fulfill", id: 101, idChecked: true });
    expect(sent[0]!.key).toMatch(/^[A-Za-z0-9_-]{8,64}$/);

    // The collected pickup moves to "Done today".
    await expect(page.getByText("Done today (2)")).toBeVisible();
  });

  test("shows a pickup another device already collected, in plain words", async ({ page }) => {
    await openDesk(page, 390);
    await pickStoreA(page);
    await search(page, "cg cap456");
    const card = page.getByTestId("pickup-card");
    // The harness collected it 20 minutes ago, so just after midnight on Guam that's "on Dec 17 at".
    await expect(card).toContainText(
      /Already collected (on [A-Z][a-z]{2} \d{1,2} )?at \d{1,2}:\d{2} [AP]M by Ana Example\./,
    );
    await expect(card.getByRole("button", { name: "Mark collected" })).toHaveCount(0);
  });

  test("marks a no-show after the pickup time with a confirmation, and warns before it ends", async ({
    page,
  }) => {
    await openDesk(page, 390);
    await pickStoreA(page);

    // Yesterday's pickup, opened from the "Pickup time has passed" group.
    await page.getByRole("button", { name: /Open CG-TEE345/ }).click();
    const card = page.getByTestId("pickup-card");
    await expect(card).toContainText("CG-TEE345");
    await card.getByRole("button", { name: "No-show" }).click();
    let dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Mark CG-TEE345 as a no-show?");
    await expect(dialog).toContainText("The member gets their points back");
    await dialog.getByRole("button", { name: "Mark no-show" }).click();
    await expect(card).toContainText("Marked as a no-show");
    await expect(card).toContainText("The points went back to the member.");

    // Tomorrow's pickup: the dialog warns first, and Keep waiting changes nothing.
    await search(page, "CG-MUG567");
    await expect(card).toContainText("CG-MUG567");
    await card.getByRole("button", { name: "No-show" }).click();
    dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Their pickup time hasn't ended yet");
    await expect(dialog).toContainText("This can't be undone.");
    await dialog.getByRole("button", { name: "Keep waiting" }).click();
    await expect(dialog).toHaveCount(0);
    await card.getByRole("button", { name: "No-show" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Mark no-show anyway" })
      .click();
    await expect(card).toContainText("Marked as a no-show");

    const sent = await requests(page);
    expect(sent.map((r) => [r.action, r.id, r.overrideWindow])).toEqual([
      ["no_show", 102, false],
      ["no_show", 104, true],
    ]);
  });

  // Slice R4: one store's visits on one day, time by time; a visit opens on the desk and moves.
  test("lists a day's visits by time and rebooks one into another time", async ({ page }) => {
    await openDesk(page, 390);
    await pickStoreA(page);
    await page.getByRole("button", { name: "Visits by day" }).click();
    const schedule = page.getByTestId("visit-schedule");
    // Yesterday's waiting pickup keeps its day on the list, marked past; tomorrow follows today.
    await expect(schedule.getByLabel("Day").locator("option").first()).toContainText(
      "(past) · 1 waiting",
    );
    const tomorrow = await schedule
      .getByLabel("Day")
      .locator("option:has-text('(today)') + option")
      .getAttribute("value");
    await schedule.getByLabel("Day").selectOption(tomorrow);
    const evening = schedule.getByTestId("visit-window").filter({ hasText: "4 – 6 PM" });
    await expect(evening).toContainText("1 booked");
    await evening.getByRole("button", { name: /Open CG-HAT234/ }).click();

    const card = page.getByTestId("pickup-card");
    await expect(card).toContainText("CG-HAT234");
    await card.getByRole("button", { name: "Rebook" }).click();
    const dialog = page.getByTestId("rebook-dialog");
    await dialog.getByLabel("Day").selectOption(tomorrow);
    await expect(dialog.getByRole("radio", { name: /4 – 6 PM/ })).toBeDisabled();
    await dialog.getByRole("radio", { name: /1 – 3 PM/ }).check();
    await page.getByTestId("rebook-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(card).toContainText("1 – 3 PM");
    expect(await undersized(page, '[data-testid="pickup-desk-view"]')).toEqual([]);
  });

  test("store-scoped staff see their store fixed, and another store's code is refused without naming it", async ({
    page,
  }) => {
    await openDesk(page, 390, "pickup");
    await expect(page.getByTestId("pickup-store-fixed")).toContainText(
      "Your store: Synthetic Store A",
    );
    await expect(page.getByLabel("Which store are you at?")).toHaveCount(0);
    await search(page, "CG-BAG678");
    await expect(page.getByText("This pickup is for another store.")).toBeVisible();
    await expect(page.locator("main")).not.toContainText("Synthetic Store B");
    await expect(page.getByTestId("pickup-card")).toHaveCount(0);
    expect(await undersized(page, "main")).toEqual([]);
  });
});
