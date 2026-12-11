// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../App";
import * as legal from "../data/legal";

// Slice L1: Current Guam's Terms, Privacy and Official Rules show the words staff keep in the
// admin, with their Last updated date, and no "preview draft" banner or points-expiry promise.

const PAGES: legal.LegalPages = {
  terms: {
    markdown: "# Points\n\nPoints can’t be sold or transferred, and have no cash value.",
    updatedAt: "2026-12-10T20:00:00Z",
  },
  privacy: { markdown: "# What we collect\n\nYour mobile number.", updatedAt: null },
  official_rules: {
    markdown: "# Free entry by mail\n\n**NO PURCHASE NECESSARY.**",
    updatedAt: "2026-12-11T03:00:00Z",
  },
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Current Guam legal pages", () => {
  it("shows the staff text with its Guam date and no draft banner", async () => {
    vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
    renderAt("/terms");
    const body = await screen.findByTestId("legal-body");
    expect(within(body).getByRole("heading", { level: 2, name: "Points" })).toBeTruthy();
    // 20:00 UTC on Dec 10 is Dec 11 in Guam.
    expect(screen.getByTestId("legal-updated").textContent).toBe("Last updated December 11, 2026.");
    expect(document.body.textContent).not.toMatch(/Preview draft|counsel approve|365/);
    expect(document.title).toBe("Terms · Current Guam");
  });

  it("serves the Official Rules at /rules, linked from the other pages", async () => {
    vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
    renderAt("/privacy");
    await screen.findByTestId("legal-body");
    expect(screen.queryByTestId("legal-updated")).toBeNull();
    const links = screen.getAllByRole("link", { name: "Official Rules" });
    expect(links.map((a) => a.getAttribute("href"))).toContain("/rules");
    fireEvent.click(links[0]!);
    const body = await screen.findByTestId("legal-body");
    expect(within(body).getByRole("heading", { name: "Free entry by mail" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Official Rules" })).toBeTruthy();
  });

  it("says the page didn't load and tries again on tap", async () => {
    const load = vi
      .spyOn(legal, "loadLegalPages")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(PAGES);
    renderAt("/terms");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This page didn’t load.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("legal-body")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
