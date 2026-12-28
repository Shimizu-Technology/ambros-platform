// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TermsPage } from "./TermsPage";
import { PrivacyPage } from "./PrivacyPage";
import { DEFAULT_SITE_SETTINGS, type PublicSiteSettings } from "../lib/siteSettings";

// Admin UX 1b: the public Terms and Privacy pages render the stored formatting. Before this they
// printed the raw text, so the live Terms page showed "# Terms of Use" with a literal "#".

function renderPage(page: React.ReactElement) {
  return render(<MemoryRouter>{page}</MemoryRouter>);
}

afterEach(() => cleanup());

describe("legal pages render formatted text", () => {
  it("shows the seeded Terms headings as headings, with no literal #", () => {
    renderPage(<TermsPage siteSettings={DEFAULT_SITE_SETTINGS} />);
    const body = screen.getByTestId("terms-body");
    expect(within(body).getByRole("heading", { level: 2, name: "Terms of Use" })).toBeTruthy();
    expect(
      within(body).getByRole("heading", { level: 3, name: "Responsible Beverage Marketing (21+)" }),
    ).toBeTruthy();
    expect(body.textContent).not.toContain("#");
    expect(body.textContent).not.toMatch(/DISCUS|Beer Institute|IARD/i);
  });

  it("renders bold, lists and safe links, and refuses javascript: links and raw HTML", () => {
    const settings: PublicSiteSettings = {
      ...DEFAULT_SITE_SETTINGS,
      privacy_markdown:
        "## Your choices\n\nYou can **always** ask.\n\n- one\n- two\n\n[Contact us](/contact) or [bad](javascript:alert(1)) <img src=x onerror=alert(1)>",
      applicant_privacy_notice: "Kept **private**.",
    };
    renderPage(<PrivacyPage siteSettings={settings} />);
    const body = screen.getByTestId("privacy-body");
    expect(within(body).getByRole("heading", { level: 3, name: "Your choices" })).toBeTruthy();
    expect(body.querySelector("strong")?.textContent).toBe("always");
    expect(body.querySelectorAll("li")).toHaveLength(2);
    expect(within(body).getByRole("link", { name: "Contact us" }).getAttribute("href")).toBe(
      "/contact",
    );
    expect(within(body).queryByRole("link", { name: "bad" })).toBeNull();
    expect(body.querySelector("img")).toBeNull();
    expect(screen.getByText("private").tagName).toBe("STRONG");
  });
});

describe("Last updated (slice L1)", () => {
  it("shows the Guam date each page's words last changed, and nothing when it isn't known", () => {
    renderPage(
      <TermsPage
        siteSettings={{ ...DEFAULT_SITE_SETTINGS, terms_updated_at: "2026-12-03T20:00:00Z" }}
      />,
    );
    expect(screen.getByTestId("terms-updated").textContent).toBe("Last updated December 4, 2026.");
    cleanup();

    renderPage(<TermsPage siteSettings={DEFAULT_SITE_SETTINGS} />);
    expect(screen.queryByTestId("terms-updated")).toBeNull();
    cleanup();

    // The Privacy page shows two texts; the newer change is the page's date.
    renderPage(
      <PrivacyPage
        siteSettings={{
          ...DEFAULT_SITE_SETTINGS,
          privacy_updated_at: "2026-12-09T00:00:00Z",
          applicant_privacy_notice_updated_at: "2026-12-01T00:00:00Z",
        }}
      />,
    );
    expect(screen.getByTestId("privacy-updated").textContent).toBe(
      "Last updated December 9, 2026.",
    );
  });
});

describe("Privacy page facts", () => {
  it("shows the preview-site note only on a preview build", () => {
    renderPage(<PrivacyPage siteSettings={DEFAULT_SITE_SETTINGS} platformMode="preview" />);
    expect(screen.getByTestId("privacy-preview-note").textContent).toContain(
      "stop before submitting",
    );
    expect(document.body.textContent).not.toMatch(
      /kept apart|deleted automatically|only to authorized Human Resources|send no applicant/i,
    );
    cleanup();

    renderPage(<PrivacyPage siteSettings={DEFAULT_SITE_SETTINGS} platformMode="production" />);
    expect(screen.queryByTestId("privacy-preview-note")).toBeNull();
    expect(document.body.textContent).not.toMatch(/preview/i);
    // The contact route for data requests stays on every build.
    expect(screen.getByRole("link", { name: "General inquiry desk" })).toBeTruthy();
  });

  it("makes no sign-in security promise and claims no age cookie", () => {
    renderPage(<PrivacyPage siteSettings={DEFAULT_SITE_SETTINGS} platformMode="production" />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Only staff whose role allows it can see applications.");
    expect(text).not.toMatch(/multi-factor|two-step|MFA/i);
    expect(text).not.toMatch(/ambros_age|cg_age/);
  });
});
