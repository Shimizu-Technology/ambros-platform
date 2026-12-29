// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

// p3.02: brand and event detail pages keep a screen-tall minimum in every state (loading, not
// found, error), so the footer starts below the fold and never jumps when the page settles.
// The fetchers are stubbed per test; `pending` keeps a page in its loading state.

const brandFetch = vi.hoisted(() => vi.fn());
const eventFetch = vi.hoisted(() => vi.fn());
vi.mock("../lib/brands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/brands")>()),
  fetchPublicBrandDetail: brandFetch,
}));
vi.mock("../lib/communityEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/communityEvents")>()),
  fetchPublicEventDetail: eventFetch,
}));

const { BrandDetailPage } = await import("./BrandDetailPage");
const { EventDetailPage } = await import("./EventDetailPage");

const pending = () => new Promise<never>(() => {});
const SCREEN_TALL = "min-h-[var(--vh-stable)]";

function renderBrand() {
  render(
    <MemoryRouter initialEntries={["/brands/synthetic-lager"]}>
      <Routes>
        <Route
          path="/brands/:slug"
          element={
            <BrandDetailPage slugOverride="synthetic-lager" apiBaseUrl="https://api.invalid" />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

function renderEvent() {
  render(
    <MemoryRouter initialEntries={["/events/synthetic-event"]}>
      <Routes>
        <Route
          path="/events/:slug"
          element={<EventDetailPage apiBaseUrl="https://api.invalid" />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

/** The page's outermost state section. */
function stateSection(inner: HTMLElement) {
  const section = inner.closest("section");
  if (!section) throw new Error("no state section");
  return section;
}

describe("detail pages keep a screen-tall minimum in every state (p3.02)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("brand: loading, not found and error", async () => {
    brandFetch.mockImplementation(pending);
    renderBrand();
    expect(screen.getByTestId("brand-detail-loading").className).toContain(SCREEN_TALL);
    cleanup();

    brandFetch.mockResolvedValue({ status: "not_found" });
    renderBrand();
    expect((await screen.findByTestId("brand-detail-not-found")).className).toContain(SCREEN_TALL);
    cleanup();

    brandFetch.mockResolvedValue({ status: "error", message: "Synthetic outage." });
    renderBrand();
    expect((await screen.findByTestId("brand-detail-error")).className).toContain(SCREEN_TALL);
  });

  it("event: loading, not found and error", async () => {
    eventFetch.mockImplementation(pending);
    renderEvent();
    expect(screen.getByTestId("event-detail-loading").className).toContain(SCREEN_TALL);
    cleanup();

    eventFetch.mockResolvedValue({ data: null, notFound: true, error: null });
    renderEvent();
    const notFound = await screen.findByRole("heading", { name: "Event not found." });
    expect(stateSection(notFound).className).toContain(SCREEN_TALL);
    cleanup();

    eventFetch.mockResolvedValue({ data: null, notFound: false, error: "Synthetic outage." });
    renderEvent();
    const error = await screen.findByRole("heading", { name: "Unable to load event" });
    expect(stateSection(error).className).toContain(SCREEN_TALL);
  });
});
