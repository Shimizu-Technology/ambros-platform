import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice 1b acceptance in a real browser: the Legal pages editor at 390px and 1280px. Staff see
// formatting, never markdown; bold, headings, lists and links round-trip (save, reload, identical
// stored text); pasted Word content keeps only the allowed formatting; javascript: links are
// refused; the seeded text saves back unchanged; and the age check asks before it acts.
// Slice L1: Current Guam's Terms, Privacy and Official rules are edited here too, and every page
// shows when it last changed and links to the live page.

const HARNESS = "/e2e-harness.html?section=site_settings";
const PATCHES = "harness.legalPatches";

type Patch = Record<string, unknown>;

// The seed text from api/app/models/site_setting.rb (the harness serves the same).
const SEED_TERMS = `# Terms of Use

These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.

## Responsible Beverage Marketing (21+)

Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

## Tobacco Corporate Information

Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.`;

const SEED_PRIVACY = `# Privacy Policy

Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

## Age checks

The Ambros Inc. site has no age check and sets no age cookie. Current Guam checks age once, when a member joins Rewards, and never keeps the date of birth.`;

const SEED_APPLICANT =
  "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.";

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(HARNESS);
  await page.evaluate(() => window.sessionStorage.clear());
  await page.goto(HARNESS);
  await terms(page).waitFor();
}

function terms(page: Page): Locator {
  return page.getByRole("textbox", { name: "Terms of use text" });
}

async function patches(page: Page): Promise<Patch[]> {
  return page.evaluate((key) => JSON.parse(window.sessionStorage.getItem(key) ?? "[]"), PATCHES);
}

async function save(page: Page) {
  const before = (await patches(page)).length;
  await page.getByRole("button", { name: "Save legal pages" }).click();
  await expect(page.getByText("Legal pages saved. They're on the website now.")).toBeVisible();
  const all = await patches(page);
  expect(all).toHaveLength(before + 1);
  return all[all.length - 1]!;
}

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"]), [role="textbox"]',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 44 - 0.5 || box.width < 44 - 0.5) {
          out.push(
            `${node.tagName.toLowerCase()} "${node.getAttribute("aria-label") ?? node.textContent?.trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`,
          );
        }
      }
    }
    return out;
  }, scope);
}

for (const width of [390, 1280]) {
  test.describe(`Legal pages at ${width}px`, () => {
    test("shows formatting with no markdown, 44px targets and no sideways scroll", async ({
      page,
    }) => {
      await open(page, width);
      await expect(page.getByRole("heading", { level: 1, name: "Legal pages" })).toBeVisible();
      await expect(terms(page).locator("h1")).toHaveText("Terms of Use");
      await expect(terms(page).locator("h2").first()).toHaveText(
        "Responsible Beverage Marketing (21+)",
      );
      const text = await page.locator("main").innerText();
      expect(text).not.toMatch(/markdown|copy version|#|\*\*/i);

      const toolbar = page.getByRole("toolbar", { name: "Terms of use text formatting" }).first();
      for (const name of [
        "Bold",
        "Italic",
        "Heading",
        "Subheading",
        "Bulleted list",
        "Numbered list",
        "Link",
        "Undo",
        "Redo",
      ]) {
        await expect(toolbar.getByRole("button", { name, exact: true })).toBeVisible();
      }
      // Undo and Redo sit side by side on one row, phones included.
      const undoBox = await toolbar
        .getByRole("button", { name: "Undo", exact: true })
        .boundingBox();
      const redoBox = await toolbar
        .getByRole("button", { name: "Redo", exact: true })
        .boundingBox();
      expect(undoBox!.y).toBe(redoBox!.y);
      expect(await undersized(page, "main")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });

    test("opens the seeded text and saves it back unchanged", async ({ page }) => {
      await open(page, width);
      await page
        .getByRole("textbox", { name: "Notice", exact: true })
        .fill("21+ · Enjoy responsibly.");
      const payload = await save(page);
      expect(payload.terms_markdown).toBe(SEED_TERMS);
      expect(payload.privacy_markdown).toBe(SEED_PRIVACY);
      expect(payload.applicant_privacy_notice).toBe(SEED_APPLICANT);
    });

    test("edits Current Guam's pages, with Last updated dates and links to both sites", async ({
      page,
    }) => {
      await open(page, width);
      await expect(page.getByRole("heading", { level: 2, name: "Ambros website" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: "Current Guam" })).toBeVisible();
      await expect(page.getByTestId("legal-terms-updated")).toHaveText("Last updated Dec 3, 2026.");
      await expect(page.getByTestId("legal-current-rules-updated")).toHaveText(
        "Last updated Dec 11, 2026.",
      );
      await expect(page.getByTestId("legal-applicant-version")).toContainText("2026-12-v1");
      const links = await page
        .getByTestId("open-on-site")
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
      expect(links).toEqual(
        expect.arrayContaining([
          "https://ambros.e2e.invalid/terms",
          "https://ambros.e2e.invalid/privacy",
          "https://current.e2e.invalid/terms",
          "https://current.e2e.invalid/privacy",
          "https://current.e2e.invalid/rules",
        ]),
      );

      const rules = page.getByRole("textbox", { name: "Official rules text" });
      await expect(rules.locator("strong")).toHaveText("NO PURCHASE NECESSARY TO ENTER OR WIN.");
      await rules.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Synthetic added line.");
      const payload = await save(page);
      expect(payload.current_official_rules_markdown).toMatch(/\n\nSynthetic added line\.$/);
      expect(payload.current_terms_markdown).toContain("Points can’t be sold or transferred");
      expect(payload).not.toHaveProperty("applicant_notice_version");
      expect(await undersized(page, "main")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });

    test("round-trips bold, headings, lists and links: save, reload, identical", async ({
      page,
    }) => {
      await open(page, width);
      const editor = terms(page);
      const toolbar = page.getByRole("toolbar", { name: "Terms of use text formatting" }).first();
      await editor.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Delete");

      await toolbar.getByRole("button", { name: "Heading", exact: true }).click();
      await page.keyboard.type("Rules for members");
      await page.keyboard.press("Enter");
      await toolbar.getByRole("button", { name: "Subheading", exact: true }).click();
      await page.keyboard.type("Points");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Points are ");
      await toolbar.getByRole("button", { name: "Bold", exact: true }).click();
      await page.keyboard.type("never");
      await toolbar.getByRole("button", { name: "Bold", exact: true }).click();
      await page.keyboard.type(" for sale.");
      await page.keyboard.press("Enter");
      await toolbar.getByRole("button", { name: "Bulleted list", exact: true }).click();
      await page.keyboard.type("Scan a code");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Pick up in store");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await toolbar.getByRole("button", { name: "Numbered list", exact: true }).click();
      await page.keyboard.type("Join");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("See ");
      await toolbar.getByRole("button", { name: "Link", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Add a link" });
      await dialog.getByLabel("Web address").fill("ambros.com/careers");
      await dialog.getByLabel("Words to show").fill("our careers page");
      await dialog.getByRole("button", { name: "Add link" }).click();
      await expect(dialog).toBeHidden();

      const expected = [
        "# Rules for members",
        "",
        "## Points",
        "",
        "Points are **never** for sale.",
        "",
        "- Scan a code",
        "- Pick up in store",
        "",
        "1. Join",
        "",
        "See [our careers page](https://ambros.com/careers)",
      ].join("\n");
      const first = await save(page);
      expect(first.terms_markdown).toBe(expected);

      await page.reload();
      await terms(page).waitFor();
      await expect(terms(page).locator("h1")).toHaveText("Rules for members");
      await expect(terms(page).locator("strong")).toHaveText("never");
      await expect(terms(page).locator("ul > li")).toHaveCount(2);
      await expect(terms(page).locator("a")).toHaveAttribute("href", "https://ambros.com/careers");
      const second = await save(page);
      expect(second.terms_markdown).toBe(expected);
    });

    test("keeps only the allowed formatting from pasted Word content", async ({ page }) => {
      await open(page, width);
      const editor = terms(page);
      await editor.click();
      await page.keyboard.press("ControlOrMeta+a");
      await editor.evaluate((node) => {
        const html = [
          '<p class="MsoTitle"><span style="font-size:28pt;color:#C00000">Holiday notice</span></p>',
          '<h1 style="color:red">Main heading</h1><h3>Third level</h3>',
          '<p class="MsoNormal"><b><span style="font-size:20pt">Big bold</span></b> <u>under</u> <s>struck</s> <i>slanted</i> <font face="Comic Sans">font</font></p>',
          '<p><a href="javascript:alert(1)">bad link</a> <a href="https://ambros.com">good link</a></p>',
          "<table><tr><td>cell one</td><td>cell two</td></tr></table>",
          '<img src="https://example.com/x.png"><ul><li>list item</li></ul><script>alert(1)</script>',
        ].join("");
        const data = new DataTransfer();
        data.setData("text/html", html);
        data.setData("text/plain", "fallback");
        node.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      });
      await expect(editor.locator("h1")).toHaveText("Main heading");
      await expect(editor.locator("img, table, u, s, span[style], font")).toHaveCount(0);
      const payload = await save(page);
      expect(payload.terms_markdown).toBe(
        [
          "Holiday notice",
          "",
          "# Main heading",
          "",
          "Third level",
          "",
          "**Big bold** under struck *slanted* font",
          "",
          "bad link [good link](https://ambros.com)",
          "",
          "cell one cell two",
          "",
          "- list item",
        ].join("\n"),
      );
    });

    test("refuses a javascript: link in the link box", async ({ page }) => {
      await open(page, width);
      await terms(page).click();
      await page.keyboard.press("End");
      await page
        .getByRole("toolbar", { name: "Terms of use text formatting" })
        .first()
        .getByRole("button", { name: "Link", exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: "Add a link" });
      await dialog.getByLabel("Web address").fill("javascript:alert(document.cookie)");
      await dialog.getByRole("button", { name: "Add link" }).click();
      await expect(dialog.getByText(/That link can't be used/)).toBeVisible();
      expect(await undersized(page, '[role="dialog"]')).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(terms(page).locator('a[href^="javascript"]')).toHaveCount(0);
    });

    test("asks before asking visitors to confirm their age again", async ({ page }) => {
      await open(page, width);
      await expect(page.getByTestId("age-check-last-asked")).toHaveText(
        "Visitors haven't been asked again yet.",
      );
      const ask = page.getByRole("button", { name: "Ask visitors to confirm their age again" });
      await ask.click();
      const confirm = page.getByRole("alertdialog", {
        name: "Ask visitors to confirm their age again?",
      });
      await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
      expect(await undersized(page, '[role="alertdialog"]')).toEqual([]);
      await confirm.getByRole("button", { name: "Ask again" }).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByTestId("age-check-last-asked")).toHaveText(
        "Last asked on Dec 10, 2026.",
      );
      expect(await patches(page)).toEqual([{ age_gate_copy_version: 2 }]);
    });
  });
}
