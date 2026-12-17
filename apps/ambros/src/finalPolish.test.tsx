// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "./App";
import { FormErrorSummary } from "./components/FormErrorSummary";
import { LeadershipRow } from "./components/LeadershipRow";
import { preloadAllPages } from "./pages";
import { ContactPage } from "./pages/ContactPage";
import type { PublicContactDesk } from "./lib/contactDesks";
import type { PublicAnnouncement } from "./lib/oceania";

// p1.16: final Phase 1 polish from the live re-audit (issue #44).

// Pages load as chunks; with them in memory a route renders at once.
beforeAll(preloadAllPages);

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Form error summary", () => {
  it("lists each field as its own left-aligned 44px button, with no separators", () => {
    const fields = [
      { key: "name", id: "f-name", label: "Full name" },
      {
        key: "work_auth",
        id: "f-auth",
        label: "Are you legally authorized to work in the territory where this role is located?",
      },
      { key: "consent", id: "f-consent", label: "Privacy notice consent" },
    ];
    render(
      <>
        <input id="f-auth" aria-label="auth" />
        <FormErrorSummary fields={fields} testId="summary" />
      </>,
    );
    const summary = screen.getByTestId("summary");
    expect(summary.getAttribute("role")).toBe("alert");
    expect(summary.textContent).toMatch(/^Check these 3 fields above:/);
    const items = within(summary).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(fields.map((f) => f.label));
    // No stray commas or full stops between the field names.
    expect(summary.textContent).not.toMatch(/,\s*$|\?,|name,/);

    fireEvent.click(within(summary).getByRole("button", { name: /legally authorized/ }));
    expect(document.activeElement?.id).toBe("f-auth");
  });

  it("shows a form-level message alone when no field is named", () => {
    render(<FormErrorSummary message="We could not send this." fields={[]} testId="summary" />);
    expect(screen.getByTestId("summary").textContent).toBe("We could not send this.");
    expect(screen.queryByRole("list")).toBeNull();
  });
});

describe("Leadership row", () => {
  it("gives a profile without a portrait a monogram in the same slot, so names line up", () => {
    render(
      <LeadershipRow
        skipRemoteFetch
        initialProfiles={[
          {
            id: 1,
            slug: "synthetic-ceo",
            name: "Synthetic A. Leader",
            title: "Chief executive officer",
            generation_label: "Second generation",
            position: 1,
            photo: {
              id: 9,
              url: "https://cdn.example.test/leader.jpg",
              alt_text: "",
              object_key: "open/leader.jpg",
              license_status: "licensed",
              usage_scope: "open_corporate",
            },
          },
          {
            id: 2,
            slug: "synthetic-gm",
            name: "Synthetic Manager",
            title: "General manager",
            generation_label: null,
            position: 2,
            photo: null,
          },
        ]}
      />,
    );
    const noPhoto = screen.getByTestId("leader-synthetic-gm");
    const monogram = screen.getByTestId("leader-monogram-synthetic-gm");
    expect(monogram.textContent).toBe("SM");
    expect(monogram.getAttribute("aria-hidden")).toBe("true");
    expect(monogram.classList.contains("lead-photo")).toBe(true);
    // Same item structure with or without a photo: slot first, then the name.
    expect(noPhoto.className).toBe(screen.getByTestId("leader-synthetic-ceo").className);
    expect(noPhoto.firstElementChild).toBe(monogram);
  });
});

describe("Island notice dismissal", () => {
  const notice: PublicAnnouncement = {
    id: 1,
    title: "Synthetic holiday hours",
    body: "Synthetic body.",
    cta_label: null,
    cta_url: null,
    branch_id: null,
    branch_slug: null,
    branch_name: null,
    timezone: "Pacific/Guam",
    starts_at: "2026-01-01T00:00:00Z",
    ends_at: null,
  };

  it("ends the title with one full stop, even when it already ends in punctuation", () => {
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialAnnouncements={[{ ...notice, title: "Preview site: Ambros Inc." }]}
        />
      </MemoryRouter>,
    );
    const banner = screen.getByTestId("live-announcement-banner");
    expect(within(banner).getByText("Preview site: Ambros Inc.").tagName).toBe("STRONG");
    expect(banner.textContent).not.toContain("Inc..");
    cleanup();

    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <AmbrosAppRoutes skipRemoteFetch initialAnnouncements={[notice]} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Synthetic holiday hours.").tagName).toBe("STRONG");
  });

  it("moves focus to the home link instead of <body> when the menu is closed", () => {
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <AmbrosAppRoutes skipRemoteFetch initialAnnouncements={[notice]} />
      </MemoryRouter>,
    );
    const banner = screen.getByTestId("live-announcement-banner");
    const close = within(banner).getByRole("button", { name: "Dismiss announcement" });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByTestId("live-announcement-banner")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ambros Inc. home");
  });

  it("keeps focus on the close button while another notice remains", () => {
    const second = { ...notice, id: 2, title: "Synthetic second notice" };
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <AmbrosAppRoutes skipRemoteFetch initialAnnouncements={[notice, second]} />
      </MemoryRouter>,
    );
    const close = within(screen.getByTestId("live-announcement-banner")).getByRole("button", {
      name: "Dismiss announcement",
    });
    close.focus();
    fireEvent.click(close);
    const banner = screen.getByTestId("live-announcement-banner");
    expect(banner.textContent).toContain("Synthetic second notice");
    const nextClose = within(banner).getByRole("button", { name: "Dismiss announcement" });
    expect(document.activeElement).toBe(nextClose);

    fireEvent.click(nextClose);
    expect(screen.queryByTestId("live-announcement-banner")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ambros Inc. home");
  });

  it("keeps focus inside the open menu", () => {
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <AmbrosAppRoutes skipRemoteFetch initialAnnouncements={[notice]} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    const menu = screen.getByTestId("mobile-menu");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss announcement" }));
    expect(menu.contains(document.activeElement)).toBe(true);
  });
});

describe("Contact page paths", () => {
  const DESK: PublicContactDesk = {
    id: 1,
    slug: "synthetic-accounts",
    name: "New accounts",
    description: "Synthetic desk.",
    hours_text: null,
    branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
    brand_category_slugs: [],
    phone: "+1 671 000 0102",
    whatsapp_e164: null,
    email: null,
    main_line_phone: null,
    display_contact_name: null,
    is_demo_placeholder: true,
    position: 1,
  };

  function renderContact(desks: PublicContactDesk[]) {
    return render(
      <MemoryRouter initialEntries={["/contact"]}>
        <ContactPage skipRemoteFetch initialContactDesks={desks} />
      </MemoryRouter>,
    );
  }

  it("offers both paths when the directory has desks, and the doors sit above the form", () => {
    renderContact([DESK]);
    expect(screen.getByTestId("contact-path-desks").getAttribute("href")).toBe(
      "/contact#who-to-contact",
    );
    expect(screen.getByTestId("contact-path-message").getAttribute("href")).toBe(
      "/contact#inquiry-form",
    );
    expect(document.getElementById("who-to-contact")).not.toBeNull();
    const section = screen.getByTestId("contact-message-section");
    const doors = within(section).getByTestId("door-chips");
    const form = within(section).getByTestId("inquiry-form");
    expect(doors.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hides the desk path when no desks are published, so it never points at nothing", () => {
    renderContact([]);
    expect(screen.queryByTestId("contact-path-desks")).toBeNull();
    expect(document.getElementById("who-to-contact")).toBeNull();
    expect(screen.getByTestId("contact-path-message")).toBeTruthy();
  });
});
