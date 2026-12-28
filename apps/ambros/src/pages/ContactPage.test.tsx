// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AmbrosAppRoutes } from "../App";
import { preloadAllPages } from "./index";
import type { PublicBranch } from "../lib/oceania";
import { CONTACT_DRAFT_PREFIX } from "./ContactPage";

function savedDrafts() {
  return Object.keys(sessionStorage)
    .filter((key) => key.startsWith(CONTACT_DRAFT_PREFIX))
    .map((key) => sessionStorage.getItem(key));
}

const SAMPLE_BRANCHES: PublicBranch[] = [
  {
    id: 1,
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    address: "Synthetic Harmon Address",
    map_url: null,
    phone: "+1 (671) 000-0001",
    contact_email: "guam-desk@example.test",
    hours_json: {},
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description: "Synthetic Guam HQ fixture.",
    sort_order: 1,
    service_markets: [],
    announcements: [],
  },
  {
    id: 2,
    slug: "saipan-marpac",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
    address: null,
    map_url: null,
    phone: null,
    contact_email: null,
    hours_json: {},
    external_consumer_url: "https://currentcnmi.com",
    external_consumer_label: "Visit Current CNMI",
    crest_media: null,
    hero_media: null,
    description: "Synthetic Saipan fixture.",
    sort_order: 2,
    service_markets: [],
    announcements: [],
  },
];

function LocationMirror() {
  const location = useLocation();
  return <div data-testid="location-search">{`${location.pathname}${location.search}`}</div>;
}

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Pages load as chunks; with them in memory a route renders at once.
beforeAll(preloadAllPages);

describe("5-Door Routed Contact Experience & Branch Hub Inquiry Links", () => {
  it.each(["preview", "production"])("links to Careers and respects the %s build", (mode) => {
    vi.stubGlobal("__PLATFORM_MODE__", mode);
    render(
      <MemoryRouter initialEntries={["/contact"]}>
        <AmbrosAppRoutes skipRemoteFetch initialBranches={SAMPLE_BRANCHES} />
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: "Apply on the Careers page." });
    expect(link.getAttribute("href")).toBe("/careers");
    const notice = screen.queryByTestId("contact-preview-banner");
    if (mode === "preview") {
      expect(notice?.textContent).toContain("Don’t submit this form.");
      expect(notice?.textContent).toContain("It saves your message here.");
      expect(notice?.textContent).toContain(
        "Only a Shimizu Technology test inbox gets an email alert.",
      );
    } else {
      expect(notice).toBeNull();
      expect(screen.queryByText(/Don’t submit this form/)).toBeNull();
    }
  });

  it("shows a normal receipt in production even if the inquiry response says preview", async () => {
    vi.stubGlobal("__PLATFORM_MODE__", "production");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            public_reference: "INQ-20261209-TEST01",
            branch_slug: "guam-hq",
            preview_mode: true,
            confirmation_message: "Synthetic preview message",
          },
          { status: 201 },
        ),
      ),
    );
    render(
      <MemoryRouter initialEntries={["/contact?door=general"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Your name/i), { target: { value: "Synthetic Buyer" } });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "buyer@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/How can we help/i), {
      target: { value: "When can I collect an order?" },
    });
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));

    expect((await screen.findByTestId("inquiry-confirmation")).textContent).toContain(
      "Thank you. We received your inquiry.",
    );
    expect(screen.queryByTestId("inquiry-preview-confirmation-notice")).toBeNull();
    expect(screen.queryByText("Synthetic preview message")).toBeNull();
  });

  it("directs delivery questions to the island office without promising posted cutoffs", () => {
    render(
      <MemoryRouter initialEntries={["/contact"]}>
        <AmbrosAppRoutes skipRemoteFetch initialBranches={SAMPLE_BRANCHES} />
      </MemoryRouter>,
    );
    const sidebar = screen.getByTestId("contact-island-companies");
    expect(sidebar.textContent).toContain("Call your island office for delivery times");
    expect(sidebar.textContent).not.toMatch(/cutoffs|holiday alerts/i);
  });

  it("never fills or offers a legacy draft with no inquiry context", () => {
    sessionStorage.setItem(
      "ambros_contact_draft_v1",
      JSON.stringify({
        contactName: "Earlier buyer",
        message: "Earlier question about a different brand",
        savedAt: Date.now(),
      }),
    );
    render(
      <MemoryRouter initialEntries={["/contact?door=general&brand=Tea&branch=guam-hq"]}>
        <AmbrosAppRoutes skipRemoteFetch initialBranches={SAMPLE_BRANCHES} />
      </MemoryRouter>,
    );

    expect((screen.getByLabelText(/Your name/i) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText(/How can we help/i) as HTMLTextAreaElement).value).toBe(
      "Can you tell me if Tea is available on Guam?",
    );
    expect(screen.queryByText(/Restore your earlier message/i)).toBeNull();
    expect(savedDrafts()).toHaveLength(0);
  });

  it("prefills a brand, follows island changes and leaves edited drafts alone", () => {
    const show = (path: string) =>
      render(
        <MemoryRouter initialEntries={[path]}>
          <AmbrosAppRoutes skipRemoteFetch initialBranches={SAMPLE_BRANCHES} />
        </MemoryRouter>,
      );
    const view = show("/contact?door=general&brand=Tea+%26+Ice&branch=saipan-marpac");
    const message = screen.getByLabelText(/How can we help/i) as HTMLTextAreaElement;
    const island = screen.getByLabelText(/^Island company/i);
    expect(message.value).toBe("Can you tell me if Tea & Ice is available on Saipan?");
    expect(savedDrafts()).toHaveLength(0);
    fireEvent.change(island, { target: { value: "guam-hq" } });
    expect(message.value).toContain("on Guam?");
    fireEvent.change(message, { target: { value: "My own question" } });
    fireEvent.change(island, { target: { value: "saipan-marpac" } });
    expect(message.value).toContain("on Saipan?");
    expect(
      screen.getByRole("button", { name: /Restore your earlier message about Tea & Ice · Guam/ }),
    ).toBeTruthy();
    fireEvent.change(island, { target: { value: "guam-hq" } });
    expect(message.value).toBe("My own question");
    view.unmount();
    show("/contact?door=general&q=another+search");
    expect((screen.getByLabelText(/How can we help/i) as HTMLTextAreaElement).value).toBe(
      "Can you tell me if another search is available on Guam?",
    );
  });

  it("treats a blank or control-only search as no brand question", () => {
    const show = (path: string) =>
      render(
        <MemoryRouter initialEntries={[path]}>
          <AmbrosAppRoutes skipRemoteFetch initialBranches={SAMPLE_BRANCHES} />
        </MemoryRouter>,
      );
    const operator = /ask the operator to connect you/i;
    const blank = show("/contact?door=general&q=%20%09%00");
    expect((screen.getByLabelText(/How can we help/i) as HTMLTextAreaElement).value).toBe("");
    expect(document.body.textContent).not.toMatch(operator);
    blank.unmount();
    window.sessionStorage.clear();
    show("/contact?door=general&q=lager");
    expect(document.body.textContent).toMatch(operator);
  });

  it("submits the prefilled search words to the selected island", async () => {
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ message: "Test response" }), { status: 422 }),
      );
    render(
      <MemoryRouter initialEntries={["/contact?door=general&q=ice+%26+tea&branch=saipan-marpac"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Your Name/i), { target: { value: "Synthetic Buyer" } });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "buyer@example.test" },
    });
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
    await screen.findByTestId("inquiry-form-error");
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({
      kind: "general",
      branch_slug: "saipan-marpac",
      message: "Can you tell me if ice & tea is available on Saipan?",
    });
  });

  it("supports all 5 doors, mobile scroll chips, URL search param persistence, and draft preservation on error", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        error: "validation_failed",
        code: "validation_failed",
        message: "Contact email must be a valid email address",
        details: { contact_email: ["must be a valid email address"] },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/contact?door=brand_partner&branch=saipan-marpac"]}>
        <LocationMirror />
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText(/Target islands/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/target Pacific islands/i)).toBeTruthy();
    // Initial door & branch read from URL params
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Contact Ambros Inc/i);
    expect(
      screen.getByRole("heading", { level: 3, name: /Brand Partner \/ Supplier/i }),
    ).toBeTruthy();
    const branchSelect = screen.getByLabelText(/^Island company/i) as HTMLSelectElement;
    expect(branchSelect.value).toBe("saipan-marpac");

    // Mobile horizontal scroll row (UI-01)
    const scrollRow = screen.getByRole("group", { name: "Inquiry doors" });
    expect(scrollRow.getAttribute("data-scroll-row")).toBe("true");
    expect(scrollRow.className).toContain("flex-nowrap");

    // Fill draft fields, switch door, verify URL updates and draft stays intact
    fireEvent.change(screen.getByLabelText(/Your Name/i), {
      target: { value: "Synthetic Buyer" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "buyer@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/How Can We Help/i), {
      target: { value: "Interested in wholesale distribution terms." },
    });

    fireEvent.click(screen.getByTestId("door-chip-new_account"));
    expect(screen.getByText("Requested desk or office: Saipan Branch")).toBeTruthy();
    expect(screen.getByTestId("location-search").textContent).toBe(
      "/contact?door=new_account&branch=saipan-marpac",
    );
    expect((screen.getByLabelText(/How Can We Help/i) as HTMLTextAreaElement).value).toBe("");
    expect((screen.getByLabelText(/Your Name/i) as HTMLInputElement).value).toBe("");

    // Change branch and verify URL updates
    fireEvent.change(branchSelect, { target: { value: "guam-hq" } });
    expect(screen.getByTestId("location-search").textContent).toBe(
      "/contact?door=new_account&branch=guam-hq",
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: /Restore your earlier message about Saipan · Brand partner/,
      }),
    );
    expect(branchSelect.value).toBe("saipan-marpac");
    expect((screen.getByLabelText(/Your Name/i) as HTMLInputElement).value).toBe("Synthetic Buyer");
    // Submit and receive 422 -> preserves user draft and renders inline error BELOW submit button (UI-07)
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("inquiry-form-error").textContent).toMatch(/valid email address/i);
    });
    const submitBtn = screen.getByTestId("inquiry-submit-btn");
    const errorBanner = screen.getByTestId("inquiry-form-error");
    expect(
      submitBtn.compareDocumentPosition(errorBanner) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect((screen.getByLabelText(/How Can We Help/i) as HTMLTextAreaElement).value).toBe(
      "Interested in wholesale distribution terms.",
    );
  });

  it("enforces required event_date, estimated_headcount, and 21+ attestation on bulk_event and submits cleanly once valid", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        public_reference: "INQ-20261209-EVT123",
        kind: "bulk_event",
        assigned_team: "events_orders",
        assigned_team_label: "Events & Sponsorships",
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        is_individual_team_request: false,
        preview_mode: true,
        confirmation_message:
          "This test site saved your message. Only a Shimizu Technology test inbox gets an email alert.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/contact?door=bulk_event&branch=guam-hq"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Your Name/i), {
      target: { value: "Synthetic Event Planner" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "events@example.test" },
    });
    expect(screen.getByText("Requested desk or office: Guam Headquarters")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Estimated cases/i), {
      target: { value: "30" },
    });
    fireEvent.change(screen.getByLabelText(/How Can We Help/i), {
      target: { value: "Need beverage delivery quote for island conference." },
    });

    // Submitting without event_date, estimated_headcount, or 21+ checkbox must block locally
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
    expect(screen.getByTestId("bulk-event-date-error").textContent).toMatch(/event date/i);
    expect(screen.getByTestId("bulk-event-headcount-error").textContent).toMatch(/headcount/i);
    expect(screen.getByTestId("bulk-event-21-plus-error").textContent).toMatch(/21 or older/i);
    expect(fetchMock).not.toHaveBeenCalled();

    // Fill required event_date, estimated_headcount, and check 21+ box
    fireEvent.change(screen.getByLabelText(/Event Date/i), {
      target: { value: "2027-02-20" },
    });
    fireEvent.change(screen.getByLabelText(/Estimated headcount/i), {
      target: { value: "120" },
    });
    fireEvent.click(screen.getByTestId("bulk-event-21-plus-checkbox"));
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-confirmation")).toBeTruthy();
    });

    expect(screen.getByTestId("inquiry-confirmation").textContent).toContain("INQ-20261209-EVT123");
    // The confirmation takes over the section: the door picker header steps aside and the
    // section stays labelled by the confirmation's own heading.
    expect(screen.queryByTestId("message-header")).toBeNull();
    expect(document.getElementById("message-title")?.textContent).toContain("INQ-20261209-EVT123");
    expect(screen.getByTestId("inquiry-preview-confirmation-notice").textContent).toBe(
      "This test site saved your message. Only a Shimizu Technology test inbox gets an email alert.",
    );

    const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(requestBody.kind).toBe("bulk_event");
    expect(requestBody.attested_21_plus).toBe(true);
    expect(requestBody.details_json.event_date).toBe("2027-02-20");
    expect(requestBody.details_json.estimated_headcount).toBe(120);
    expect(requestBody.details_json.estimated_cases).toBe(30);
  });

  it("persists contact form draft in sessionStorage across remounts and clears it immediately after successful submit (UX-05)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        public_reference: "INQ-20261209-DRF789",
        kind: "new_account",
        assigned_team: "sales_accounts",
        assigned_team_label: "New Accounts",
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        is_individual_team_request: false,
        preview_mode: true,
        confirmation_message:
          "This test site saved your message. Only a Shimizu Technology test inbox gets an email alert.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const firstRender = render(
      <MemoryRouter initialEntries={["/contact?door=new_account&branch=guam-hq"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Your Name/i), {
      target: { value: "Persistent Draft User" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "draft@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/How Can We Help/i), {
      target: { value: "Draft message that must survive reload/back." },
    });

    expect(savedDrafts()[0]).toContain("Persistent Draft User");

    // Unmount and remount to simulate reload / navigating away and back
    firstRender.unmount();

    render(
      <MemoryRouter initialEntries={["/contact?door=new_account&branch=guam-hq"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );

    expect((screen.getByLabelText(/Your Name/i) as HTMLInputElement).value).toBe(
      "Persistent Draft User",
    );
    expect((screen.getByLabelText(/Email address/i) as HTMLInputElement).value).toBe(
      "draft@example.test",
    );
    expect((screen.getByLabelText(/How Can We Help/i) as HTMLTextAreaElement).value).toBe(
      "Draft message that must survive reload/back.",
    );

    // Successful submit clears sessionStorage immediately
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("inquiry-confirmation")).toBeTruthy();
    });
    expect(savedDrafts()).toHaveLength(0);
  });

  it("captures sponsorship individual_team scope flag and wires pre-selected branch links on /oceania/:slug", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        public_reference: "INQ-20261209-SPN456",
        kind: "sponsorship",
        assigned_team: "marketing_community",
        assigned_team_label: "Events & Sponsorships",
        branch_slug: "saipan-marpac",
        branch_name: "Saipan Branch",
        is_individual_team_request: true,
        preview_mode: true,
        confirmation_message: "Preview Mode — sandbox confirmation.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/contact?door=sponsorship&branch=saipan-marpac"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranches={SAMPLE_BRANCHES}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/flagged for review/)).toBeTruthy();
    expect(screen.getByTestId("sponsorship-scope-fieldset")).toBeTruthy();
    expect(screen.getByText("Requested desk or office: Saipan Branch")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Individual team request/i));
    fireEvent.change(screen.getByLabelText(/Your Name/i), {
      target: { value: "Synthetic Team Coach" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "coach@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/How Can We Help/i), {
      target: { value: "Requesting uniform sponsorship for a single weekend team." },
    });

    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-confirmation")).toBeTruthy();
    });

    const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(requestBody.kind).toBe("sponsorship");
    expect(requestBody.branch_slug).toBe("saipan-marpac");
    expect(requestBody.sponsorship_scope).toBe("individual_team");
    expect(requestBody.details_json.sponsorship_scope).toBe("individual_team");

    // Verify /oceania/saipan-marpac exposes pre-filled 5-door links for Saipan
    cleanup();
    render(
      <MemoryRouter initialEntries={["/oceania/saipan-marpac"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialBranch={SAMPLE_BRANCHES[1]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("branch-contact-desk-section")).toBeTruthy();
    expect(screen.getByTestId("branch-door-link-new_account").getAttribute("href")).toBe(
      "/contact?door=new_account&branch=saipan-marpac#inquiry-form",
    );
    expect(screen.getByTestId("branch-door-link-sponsorship").getAttribute("href")).toBe(
      "/contact?door=sponsorship&branch=saipan-marpac#inquiry-form",
    );
  });
});
