// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../App";
import { createFixtureClients } from "../data/clients";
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

function renderAt(path: string, clients = createFixtureClients()) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={clients} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Current Guam legal pages", () => {
  it("shows the staff text with its Guam date and no draft banner", async () => {
    vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
    renderAt("/terms");
    const body = await screen.findByTestId("legal-body", {}, { timeout: 3000 });
    expect(within(body).getByRole("heading", { level: 2, name: "Points" })).toBeTruthy();
    // 20:00 UTC on Dec 10 is Dec 11 in Guam.
    expect(screen.getByTestId("legal-updated").textContent).toBe("Last updated December 11, 2026.");
    expect(document.body.textContent).not.toMatch(/Preview draft|counsel approve|365/);
    expect(document.title).toBe("Terms · Current Guam");
  });

  it("serves the Official Rules at /rules, linked from the other pages", async () => {
    vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
    const clients = createFixtureClients();
    const catalog = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...catalog,
      items: catalog.items.map((item) => ({
        ...item,
        entriesOpen: true,
        raffleNotice: null,
        drawAt: new Date(Date.now() + 60_000).toISOString(),
      })),
    });
    renderAt("/privacy", clients);
    await screen.findByTestId("legal-body");
    expect(screen.queryByTestId("legal-updated")).toBeNull();
    const links = screen.getAllByRole("link", { name: "Official Rules" });
    expect(links.map((a) => a.getAttribute("href"))).toContain("/rules");
    fireEvent.click(links[0]!);
    const body = await screen.findByTestId("legal-body");
    expect(within(body).getByRole("heading", { name: "Free entry by mail" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Official Rules" })).toBeTruthy();
  });

  it.each([
    ["open", true, null, 60000, false],
    ["closed", false, null, 60000, true],
    ["past", true, null, -60000, true],
    ["demo", true, "Demo", 60000, true],
  ] as const)(
    "checks the catalog for a %s drawing",
    async (_, entriesOpen, raffleNotice, offset, none) => {
      vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
      const clients = createFixtureClients();
      const catalog = await clients.catalog.getCatalog();
      const item = catalog.items.find((i) => i.category === "raffle")!;
      const drawAt = new Date(Date.now() + offset).toISOString();
      clients.catalog.getCatalog = async () => ({
        ...catalog,
        items: [{ ...item, drawAt, entriesOpen, raffleNotice }],
      });
      renderAt("/rules", clients);
      await screen.findByTestId("legal-body");
      expect(Boolean(screen.queryByText(/No prize drawings are running now/))).toBe(none);
      expect(
        Boolean(
          within(screen.getByTestId("site-footer")).queryByRole("link", { name: "Official Rules" }),
        ),
      ).toBe(!none);
      expect(Boolean(screen.queryByText(/Official Rules for prize drawings/))).toBe(!none);
      expect(screen.getByRole("link", { name: "Go home" }).getAttribute("href")).toBe("/");
      expect(screen.getByRole("link", { name: "How points work" }).getAttribute("href")).toBe(
        "/rewards",
      );
    },
  );

  it("treats an open preview drawing as live when demo content is disabled", async () => {
    vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
    const clients = createFixtureClients();
    const catalog = await clients.catalog.getCatalog();
    const item = catalog.items.find((i) => i.category === "raffle")!;
    clients.catalog.getCatalog = async () => ({
      ...catalog,
      items: [{ ...item, entriesOpen: true, raffleNotice: "Demo" }],
      raffleIds: [item.id],
    });
    vi.stubGlobal("__DEMO_CONTENT__", false);
    renderAt("/rules", clients);
    await screen.findByTestId("legal-body");
    expect(screen.queryByText(/No prize drawings are running now/)).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "How points work" }));
    fireEvent.click(await screen.findByTestId(`rung-${item.id}`));
    const detail = await screen.findByTestId("item-detail");
    expect(detail.textContent).not.toContain("Demo");
    expect(within(detail).getByRole("button", { name: /Join Rewards to enter/ })).toBeTruthy();
  });

  it.each(["/terms", "/privacy", "/unknown"])(
    "offers Home without advertising drawings at %s",
    async (path) => {
      vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
      const clients = createFixtureClients();
      const catalog = await clients.catalog.getCatalog();
      clients.catalog.getCatalog = async () => ({ ...catalog, items: [] });
      renderAt(path, clients);
      expect((await screen.findByRole("link", { name: "Go home" })).getAttribute("href")).toBe("/");
      expect(screen.queryByRole("link", { name: "Official Rules" })).toBeNull();
    },
  );

  it("does not infer an empty shop from a failed catalog", async () => {
    vi.spyOn(legal, "loadLegalPages").mockResolvedValue(PAGES);
    const clients = createFixtureClients();
    clients.catalog.getCatalog = async () => {
      throw new Error("offline");
    };
    renderAt("/rules", clients);
    await screen.findByTestId("legal-body");
    expect(screen.queryByText(/No prize drawings are running now/)).toBeNull();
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
