import { expect, test, type Page } from "@playwright/test";

// Slice 1e acceptance in a real browser: the grouped sidebar, one name per screen, the Overview
// tasks, Back and Forward, the phone menu, and the phone-width guards (no sideways scroll, no
// iOS zoom on input focus, 44px targets). Runs on the synthetic harness API.

const HARNESS = "/e2e-harness.html";

// Every screen the Owner can open, with its sidebar name.
const SCREENS: [section: string, name: string][] = [
  ["dashboard", "Overview"],
  ["homepage", "Homepage"],
  ["brands", "Brands"],
  ["history", "History"],
  ["leadership", "Leadership"],
  ["events", "Community & events"],
  ["branches", "Islands"],
  ["announcements", "Announcements"],
  ["contact_desks", "Contact desks"],
  ["this_week", "This Week"],
  ["promotions", "Promotions"],
  ["rewards_qr", "QR cards"],
  ["rewards_shop", "Rewards shop"],
  ["inquiries", "Inquiries"],
  ["careers", "Careers"],
  ["applications", "Careers"],
  ["staff", "Staff"],
  ["roles", "Roles"],
  ["site_settings", "Legal pages"],
  ["audit_logs", "Activity log"],
];

/** The screen's title. Headings typed inside a rich-text editor are page content, not titles. */
function title(page: Page) {
  return page.locator("h1:not(.rt-content h1)");
}

async function open(page: Page, section: string, query = "") {
  await page.goto(`${HARNESS}?section=${section}${query}`);
  const name = SCREENS.find(([id]) => id === section)?.[1] ?? "Overview";
  await expect(title(page)).toHaveText(name);
  // Let the screen's data arrive and lay out.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
}

/** Anything wider than the screen that isn't inside its own sideways-scrolling box. */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const width = window.innerWidth;
    const clipped = (el: Element) => {
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const x = getComputedStyle(node).overflowX;
        if (x === "auto" || x === "scroll" || x === "hidden" || x === "clip") return true;
      }
      return false;
    };
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (getComputedStyle(el).position === "fixed") continue;
      if ((box.right > width + 1 || box.left < -1) && !clipped(el)) {
        offenders.push(
          `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}" ${Math.round(box.left)}..${Math.round(box.right)}`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      width,
      offenders: offenders.slice(0, 5),
    };
  });
}

test.describe("phone width (390px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const [section, name] of SCREENS) {
    test(`${name} (${section}) fits the screen and its inputs are 16px or more`, async ({
      page,
    }) => {
      await open(page, section);
      const result = await overflow(page);
      expect(result.scrollWidth).toBeLessThanOrEqual(result.width);
      expect(result.offenders).toEqual([]);

      const small = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="range"]):not([type="file"]), select, textarea, [contenteditable="true"]',
          ),
        )
          .filter((el) => el.getBoundingClientRect().width > 0)
          .map((el) => ({
            what: `${el.tagName.toLowerCase()}#${el.id || el.getAttribute("aria-label") || ""}`,
            size: parseFloat(getComputedStyle(el).fontSize),
          }))
          .filter((x) => x.size < 16),
      );
      expect(small).toEqual([]);
    });
  }

  test("the menu scrolls on its own, the page behind stays put, and Escape returns focus", async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 390, height: 520 });
    await open(page, "homepage");
    await page.evaluate(() => window.scrollTo(0, 300));
    const pageY = await page.evaluate(() => window.scrollY);

    const menu = page.getByRole("button", { name: "Menu" });
    await menu.click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    await expect(page.locator("body")).toHaveCSS("overflow", "hidden");

    const list = page.getByTestId("nav-drawer-scroll");
    const before = await list.evaluate((el) => el.scrollTop);
    const box = (await list.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageY);

    // The last row can be reached and sits inside the visible list; the account stays pinned.
    const last = drawer.locator("[data-nav-item]").last();
    await expect(last).toHaveText("Activity log");
    await last.scrollIntoViewIfNeeded();
    const lastBox = (await last.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
    await expect(drawer.getByRole("button", { name: "Sign out" })).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(pageY);

    // Every row and control in the menu is 44px or more.
    const small = await drawer.evaluate((root) =>
      Array.from(root.querySelectorAll<HTMLElement>("button"))
        .map((b) => ({
          t: b.textContent?.trim() || b.getAttribute("aria-label"),
          r: b.getBoundingClientRect(),
        }))
        .filter(({ r }) => r.height < 43.5 || r.width < 43.5)
        .map(({ t, r }) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);

    // Tab never leaves the menu. (WebKit's Tab skips buttons by default, so Chromium checks it.)
    for (let i = 0; i < (browserName === "webkit" ? 0 : 30); i += 1) {
      await page.keyboard.press("Tab");
      expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
  });

  test("respects reduced motion in the menu", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "dashboard");
    await page.getByRole("button", { name: "Menu" }).click();
    const property = await page
      .getByTestId("nav-drawer")
      .evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(property).toBe("none");
  });
});

test.describe("desktop (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the Owner's sidebar has plain group headings, 44px rows, and each screen's h1 matches its row", async ({
    page,
  }) => {
    await open(page, "dashboard");
    const nav = page.getByRole("navigation", { name: "Admin sections" });
    await expect(nav.getByTestId("nav-group-heading")).toHaveText([
      "Ambros website",
      "Islands & announcements",
      "Current Guam",
      "Rewards",
      "Inquiries & careers",
      "Settings",
    ]);
    await expect(nav.getByText("Rewards pickup")).toHaveCount(0);

    const rows = nav.locator("[data-nav-item]");
    const heights = await rows.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height),
    );
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);

    for (const label of await rows.allTextContents()) {
      await nav.getByRole("button", { name: label, exact: true }).click();
      await expect(title(page)).toHaveText(label);
      await expect(nav.getByRole("button", { name: label, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
    }
  });

  test("first click: 'post a holiday notice for Saipan' reaches Announcements in one click", async ({
    page,
  }) => {
    await open(page, "dashboard");
    await expect(page.getByRole("heading", { name: "What do you want to do?" })).toBeVisible();
    await expect(page.getByTestId("inquiries-count")).toHaveText("1 new");
    await expect(page.getByText(/Phase 2|upcoming modules/i)).toHaveCount(0);
    await page.getByRole("button", { name: /^Post an announcement/ }).click();
    await expect(title(page)).toHaveText("Announcements");
  });

  test("Back and Forward move between screens and keep the Activity log filters", async ({
    page,
  }) => {
    await open(page, "dashboard");
    const nav = page.getByRole("navigation", { name: "Admin sections" });
    await nav.getByRole("button", { name: "Activity log", exact: true }).click();
    await expect(title(page)).toHaveText("Activity log");
    const who = page.getByLabel("Who");
    await who.selectOption({ label: "Synthetic Owner" });
    await expect(page).toHaveURL(/who=1/);

    await nav.getByRole("button", { name: "Brands", exact: true }).click();
    await expect(title(page)).toHaveText("Brands");
    await expect(page).not.toHaveURL(/who=1/);

    await page.goBack();
    await expect(title(page)).toHaveText("Activity log");
    await expect(page.getByLabel("Who")).toHaveValue("1");

    await page.goForward();
    await expect(title(page)).toHaveText("Brands");

    await page.goBack();
    await page.goBack();
    await expect(title(page)).toHaveText("Activity log");
    await page.goBack();
    await expect(title(page)).toHaveText("Overview");
  });

  test("keyboard: the skip link comes first and jumps to the screen", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName === "webkit",
      "WebKit's Tab skips buttons and links by default (macOS setting).",
    );
    await open(page, "dashboard");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(page.locator("#admin-main")).toBeFocused();
    await page.keyboard.press("Tab");
    // The next stop is the first Overview task, not the sidebar.
    await expect(page.locator(":focus")).toHaveAttribute("data-task", "announcements");
  });

  test("shows the Test site label only on the preview platform", async ({ page }) => {
    await open(page, "dashboard");
    await expect(page.getByTestId("test-site-label")).toHaveCount(0);
    await open(page, "dashboard", "&platform=preview");
    await expect(page.getByTestId("test-site-label").first()).toHaveText("Test site");
  });

  test("pickup-only staff get a plain Overview, never the unbuilt pickup screen", async ({
    page,
  }) => {
    await page.goto(`${HARNESS}?section=rewards_pickup&as=pickup`);
    await expect(title(page)).toHaveText("Overview");
    await expect(page.getByText("Nothing to do here yet.")).toBeVisible();
    await expect(page.getByText("Rewards pickup")).toHaveCount(0);
  });
});
