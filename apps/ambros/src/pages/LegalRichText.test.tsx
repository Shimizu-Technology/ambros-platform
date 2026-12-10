// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TermsPage } from "./SectionStubPages";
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
