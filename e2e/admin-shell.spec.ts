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
  ["rewards_pickup", "Rewards pickup"],
  ["members", "Members"],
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
  await expect(page).toHaveTitle(`${name} · Ambros Admin`);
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

// What to open on each screen before measuring, so the add and edit forms (and their date
// inputs) are measured too. A step that can't be found fails the test.
type Step = { role: "button" | "tab"; name: string | RegExp };
const button = (name: string | RegExp): Step => ({ role: "button", name });
const tab = (name: string | RegExp): Step => ({ role: "tab", name });
const STEPS: Record<string, Step[]> = {
  brands: [button("Add Brand")],
  history: [button("Add Milestone")],
  leadership: [button("Add a leader")],
  contact_desks: [button("New desk")],
  events: [button("New Initiative"), tab(/^Curated Events/), button("New Event")],
  announcements: [button(/^Edit/)],
  promotions: [button(/^Edit /)],
  rewards_shop: [
    button("Add merch item"),
    button("Pickup stores"),
    button("New store"),
    button("Pickups"),
  ],
  careers: [button("Add a job"), tab("Application forms"), button("Make a form")],
  staff: [button("Invite staff")],
};

/** Everything a phone check measures on the current view. */
async function phoneProblems(page: Page) {
  const result = await overflow(page);
  return page.evaluate(
    ({ result }) => {
      const problems: string[] = [];
      if (result.scrollWidth > result.width) {
        problems.push(`page is ${result.scrollWidth}px wide`);
      }
      problems.push(...result.offenders.map((o: string) => `too wide: ${o}`));

      const visible = (el: Element) => el.getBoundingClientRect().width > 0;
      // iOS zooms on focus below 16px.
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="range"]):not([type="file"]), select, textarea, [contenteditable="true"]',
        ),
      ).filter(visible)) {
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 16) problems.push(`${el.tagName.toLowerCase()}#${el.id} text is ${size}px`);
      }
      // iOS sizes a select from its longest option, whatever the CSS says.
      for (const option of Array.from(document.querySelectorAll("option"))) {
        const text = option.textContent ?? "";
        if (text.length > 80) problems.push(`option ${text.length} chars: ${text.slice(0, 40)}`);
      }
      // No control is cut off by a box that hides its overflow (a list's overflow-hidden, say):
      // the page-width check can't see those, because nothing sticks out of the page. A box that
      // scrolls is fine (the control can be scrolled to), and a fully collapsed panel isn't
      // measured (it doesn't overlap the control vertically).
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>(
          "main button, main a[href], main input, main select, main textarea, main [role='tab'], [role='dialog'] button",
        ),
      )) {
        const box = el.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1) continue;
        for (
          let node = el.parentElement;
          node && node !== document.body;
          node = node.parentElement
        ) {
          // Horizontal only: a box with overflow-x hidden and overflow-y auto still cuts off sideways.
          const overflowX = getComputedStyle(node).overflowX;
          if (overflowX === "auto" || overflowX === "scroll") break;
          if (overflowX !== "hidden" && overflowX !== "clip") continue;
          const clip = node.getBoundingClientRect();
          const overlapsVertically = box.bottom > clip.top && box.top < clip.bottom;
          if (overlapsVertically && (box.right > clip.right + 1 || box.left < clip.left - 1)) {
            problems.push(
              `clipped: ${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(box.left)}..${Math.round(box.right)} in ${Math.round(clip.left)}..${Math.round(clip.right)}`,
            );
            break;
          }
        }
      }
      // Header buttons are 44px.
      for (const button of Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="page-header"] button'),
      ).filter(visible)) {
        const box = button.getBoundingClientRect();
        if (box.height < 43.5) {
          problems.push(
            `header button "${button.textContent?.trim()}" ${Math.round(box.height)}px`,
          );
        }
      }
      // Headings never skip a level (h1, then h2, then h3), outside editors and dialogs.
      let previous = 0;
      for (const heading of Array.from(
        document.querySelectorAll<HTMLElement>("main h1, main h2, main h3, main h4"),
      )) {
        if (heading.closest(".rt-content, [role='dialog']") || !visible(heading)) continue;
        const level = Number(heading.tagName[1]);
        if (previous && level > previous + 1) {
          problems.push(
            `h${level} "${heading.textContent?.trim().slice(0, 30)}" after h${previous}`,
          );
        }
        previous = level;
      }
      return problems;
    },
    { result },
  );
}

// From 640px an announcement row puts its buttons beside the text. A long notice must give way to
// the buttons: they keep their natural width (no squeezed or wrapped labels), stay inside the row,
// and the delete confirmation fits too.
for (const width of [768, 1280]) {
  test(`a long announcement keeps its buttons whole at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "announcements");
    const row = page.getByTestId("announcement-row-52");

    const measure = () =>
      row.evaluate((el) => {
        const rowBox = el.getBoundingClientRect();
        const issues: string[] = [];
        for (const control of Array.from(el.querySelectorAll<HTMLElement>("button, a[href]"))) {
          const box = control.getBoundingClientRect();
          const label = (control.textContent ?? "").trim().slice(0, 30);
          if (box.right > rowBox.right + 1 || box.left < rowBox.left - 1) {
            issues.push(`"${label}" outside the row`);
          }
          // Squeezed below its content, or its label wrapped onto a second line.
          if (control.scrollWidth > control.clientWidth + 1) issues.push(`"${label}" squeezed`);
          // The visible label's lines (screen-reader-only text doesn't count).
          const tops = new Set<number>();
          const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent?.trim() || node.parentElement?.closest(".sr-only")) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) {
              if (rect.width > 0) tops.add(Math.round(rect.top));
            }
          }
          if (tops.size > 1) issues.push(`"${label}" wraps`);
        }
        return issues;
      });

    expect(await measure()).toEqual([]);
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(row.getByRole("button", { name: "Confirm" })).toBeVisible();
    expect(await measure()).toEqual([]);
  });
}

test.describe("phone width (390px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the phone guards are in the stylesheet (they matter on iOS, not here)", async ({
    page,
  }) => {
    await open(page, "homepage");
    const styles = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.innerHTML =
        '<div class="grid"><span id="g"></span></div><fieldset id="f"></fieldset><select id="s"></select><select id="l" size="4"></select><select id="m" multiple></select>';
      document.querySelector("main")!.append(probe);
      const css = (id: string) => getComputedStyle(document.getElementById(id)!);
      const out = {
        gridItemMinWidth: css("g").minWidth,
        fieldsetMinWidth: css("f").minWidth,
        selectMinWidth: css("s").minWidth,
        selectMaxWidth: css("s").maxWidth,
        wrap: getComputedStyle(document.body).overflowWrap,
        clip: getComputedStyle(document.documentElement).overflowX,
        scheme: getComputedStyle(document.documentElement).colorScheme,
        selectDrawn: css("s").appearance,
        listBoxNative: css("l").appearance,
        multipleNative: css("m").appearance,
      };
      probe.remove();
      return out;
    });
    expect(styles).toEqual({
      gridItemMinWidth: "0px",
      fieldsetMinWidth: "0px",
      selectMinWidth: "0px",
      selectMaxWidth: "100%",
      wrap: "anywhere",
      clip: "clip",
      scheme: "light",
      selectDrawn: "none",
      listBoxNative: "auto",
      multipleNative: "auto",
    });
  });

  test("high-contrast mode gets the system's own select back", async ({ page, browserName }) => {
    test.skip(browserName === "webkit", "Playwright emulates forced colors in Chromium only.");
    await page.emulateMedia({ forcedColors: "active" });
    await open(page, "audit_logs");
    const select = page.getByLabel("Who");
    await expect(select).toHaveCSS("appearance", "auto");
    await expect(select).toHaveCSS("background-image", "none");
  });

  test("the Homepage photo pickers fit a phone, closed and open", async ({ page }) => {
    await open(page, "homepage");
    expect(await phoneProblems(page)).toEqual([]);
    await page.getByTestId("homepage-mosaic-add").click();
    const dialog = page.getByTestId("photo-picker-dialog");
    await dialog.getByTestId("photo-picker-grid").waitFor();
    expect(await phoneProblems(page)).toEqual([]);
  });

  for (const [section, name] of SCREENS) {
    test(`${name} (${section}) fits the screen, with its forms open`, async ({ page }) => {
      await open(page, section);
      const problems = await phoneProblems(page);
      for (const step of STEPS[section] ?? []) {
        const control = page
          .getByRole(step.role, { name: step.name, exact: typeof step.name === "string" })
          .first();
        await expect(control, `step ${step.role} ${String(step.name)}`).toBeVisible();
        await control.click();
        await page.waitForTimeout(250);
        problems.push(
          ...(await phoneProblems(page)).map((p) => `after "${String(step.name)}": ${p}`),
        );
      }
      expect([...new Set(problems)]).toEqual([]);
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
    // The page is pinned in place (iOS ignores overflow: hidden alone).
    await expect(page.locator("body")).toHaveCSS("position", "fixed");
    await expect(page.locator("body")).toHaveCSS("top", `-${pageY}px`);

    const list = page.getByTestId("nav-drawer-scroll");
    const before = await list.evaluate((el) => el.scrollTop);
    const box = (await list.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
    await expect(page.locator("body")).toHaveCSS("top", `-${pageY}px`);

    // The last row can be reached and sits inside the visible list; the account stays pinned.
    const last = drawer.locator("[data-nav-item]").last();
    await expect(last).toHaveText("Activity log");
    await last.scrollIntoViewIfNeeded();
    const lastBox = (await last.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
    await expect(drawer.getByRole("button", { name: "Sign out" })).toBeInViewport();
    await expect(page.locator("body")).toHaveCSS("top", `-${pageY}px`);
    // The skip link is out of reach while the menu is open.
    await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveCount(0);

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
    // Unpinned, and back where the person was.
    await expect(page.locator("body")).not.toHaveCSS("position", "fixed");
    expect(await page.evaluate(() => window.scrollY)).toBe(pageY);
  });

  test("picking a screen in the menu opens it at the top", async ({ page }) => {
    await open(page, "homepage");
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await drawer.getByRole("button", { name: "Brands", exact: true }).click();
    await expect(title(page)).toHaveText("Brands");
    await expect(page).toHaveTitle("Brands · Ambros Admin");
    await expect(page.locator("body")).not.toHaveCSS("position", "fixed");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole("button", { name: "Menu" })).not.toBeFocused();
  });

  test("a dialog keeps the focused field visible when the keyboard shrinks the screen", async ({
    page,
  }) => {
    // iOS's keyboard shrinks only the visible area (visualViewport), not the page. Browsers here
    // can't do that, so the page gets a stand-in visualViewport the test can shrink.
    await page.addInitScript(() => {
      const fake = new EventTarget() as EventTarget & Record<string, number>;
      Object.assign(fake, {
        height: window.innerHeight,
        width: 390,
        offsetTop: 0,
        offsetLeft: 0,
        scale: 1,
      });
      Object.defineProperty(window, "visualViewport", { value: fake, configurable: true });
      (window as unknown as { __keyboard: (h: number) => void }).__keyboard = (height) => {
        fake.height = height;
        fake.dispatchEvent(new Event("resize"));
      };
    });
    await page.setViewportSize({ width: 390, height: 760 });
    await open(page, "staff");
    await page.getByRole("button", { name: "Invite staff" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite a staff member" });
    await expect(dialog).toBeVisible();

    // iOS order: the field takes focus first, then the keyboard opens.
    const field = dialog.locator("input, select, textarea").last();
    await field.focus();
    await page.evaluate(() =>
      (window as unknown as { __keyboard: (h: number) => void }).__keyboard(330),
    );

    const overlay = page.getByTestId("dialog-overlay");
    await expect.poll(() => overlay.evaluate((el) => el.getBoundingClientRect().height)).toBe(330);
    await expect(field).toBeFocused();
    // The field sits inside the visible part of the dialog's scrolling body, above the keyboard.
    await expect
      .poll(() =>
        field.evaluate((el) => {
          const body = el.closest(".overflow-y-auto")!.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return box.top >= body.top - 1 && box.bottom <= body.bottom + 1 && box.bottom <= 330;
        }),
      )
      .toBe(true);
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
    await expect(nav.getByRole("button", { name: "Rewards pickup" })).toBeVisible();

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
    await expect(page).toHaveTitle("Activity log · Ambros Admin");
    const who = page.getByLabel("Who");
    await who.selectOption({ label: "Synthetic Owner" });
    await expect(page).toHaveURL(/who=1/);

    await nav.getByRole("button", { name: "Brands", exact: true }).click();
    await expect(title(page)).toHaveText("Brands");
    await expect(page).toHaveTitle("Brands · Ambros Admin");
    await expect(page).not.toHaveURL(/who=1/);

    await page.goBack();
    await expect(title(page)).toHaveText("Activity log");
    await expect(page).toHaveTitle("Activity log · Ambros Admin");
    await expect(page.getByLabel("Who")).toHaveValue("1");

    await page.goForward();
    await expect(title(page)).toHaveText("Brands");
    await expect(page).toHaveTitle("Brands · Ambros Admin");

    await page.goBack();
    await page.goBack();
    await expect(title(page)).toHaveText("Activity log");
    await expect(page).toHaveTitle("Activity log · Ambros Admin");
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
    // The next stop is the most urgent "Needs you now" line (slice O1), not the sidebar.
    await expect(page.locator(":focus")).toHaveAttribute("data-need", "pickups_today");
  });

  test("shows the Test site label only on the preview platform", async ({ page }) => {
    await open(page, "dashboard");
    await expect(page.getByTestId("test-site-label")).toHaveCount(0);
    await open(page, "dashboard", "&platform=preview");
    await expect(page.getByTestId("test-site-label").first()).toHaveText("Test site");
  });

  test("pickup-only staff land on a 'Look up a pickup' tile, and a pickup link opens the desk", async ({
    page,
  }) => {
    await page.goto(`${HARNESS}?section=rewards_pickup&as=pickup`);
    await expect(title(page)).toHaveText("Rewards pickup");
    await expect(page.getByTestId("pickup-store-fixed")).toContainText("Synthetic Store A");

    await page.goto(`${HARNESS}?section=dashboard&as=pickup`);
    await expect(title(page)).toHaveText("Overview");
    await expect(page.getByText("Nothing to do here yet.")).toHaveCount(0);
    await page.getByRole("button", { name: /^Look up a pickup/ }).click();
    await expect(title(page)).toHaveText("Rewards pickup");
  });
});
