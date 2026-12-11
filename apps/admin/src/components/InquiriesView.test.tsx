// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminShell } from "../App";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { ageInDays, ageWords, replyHref } from "../lib/inquiryWords";
import type { AdminInquiriesResponse, AdminInquiry, AdminMeResponse } from "../types/admin";
import { InquiriesView } from "./InquiriesView";
import { branchScope, fixtureAssignment, permissionMap } from "../test/roleFixtures";

// Slice I1: the Inquiries screen in plain words on the UI kit. Search goes to the server (every
// page), Mine / Unassigned / All tabs, reply and call links, New ↔ Assigned with the person,
// closing outcomes, the notes timeline and the printable handoff.

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY - 60_000).toISOString();

const SAMPLE_INQUIRIES: AdminInquiry[] = [
  {
    id: 101,
    public_reference: "INQ-20261209-SPN101",
    kind: "sponsorship",
    kind_label: "Sponsorship / Community Event",
    assigned_team: "marketing_community",
    assigned_team_label: "Marketing & Community",
    branch_id: 2,
    branch_slug: "saipan-marpac",
    branch_name: "Saipan Branch",
    contact_name: "Synthetic Coach",
    contact_email: "coach@example.test",
    contact_phone: "+1 (670) 000-0201",
    organization_name: "Synthetic Island Club",
    message: "Single team uniform sponsorship request for weekend league.",
    details_json: { sponsorship_scope: "individual_team", event_name: "Saipan Summer Cup" },
    attested_21_plus: false,
    is_individual_team_request: true,
    status: "new",
    closing_outcome: null,
    assigned_to_staff_user_id: null,
    assigned_to_staff_user_name: null,
    notes: [],
    is_sample: false,
    created_at: daysAgo(3),
    updated_at: daysAgo(3),
  },
  {
    id: 102,
    public_reference: "INQ-20261209-BLK102",
    kind: "bulk_event",
    kind_label: "Bulk / Event Beverage Order",
    assigned_team: "events_orders",
    assigned_team_label: "Events & Bulk Orders",
    branch_id: 1,
    branch_slug: "guam-hq",
    branch_name: "Guam Headquarters",
    contact_name: "Synthetic Event Host",
    contact_email: "host@example.test",
    contact_phone: "+1 (671) 000-0202",
    organization_name: "Synthetic Gala Committee",
    message: "Requesting beverage quote for 200 guests.",
    details_json: { event_date: "2027-01-20", estimated_headcount: 200, estimated_cases: 40 },
    attested_21_plus: true,
    is_individual_team_request: false,
    status: "assigned",
    closing_outcome: null,
    assigned_to_staff_user_id: 1,
    assigned_to_staff_user_name: "Synthetic Super Admin",
    notes: [
      {
        id: 9,
        body: "Initial quote drafted.",
        source: "imported",
        author_staff_user_id: null,
        author_name: null,
        created_at: "2026-12-09T02:00:00Z",
      },
    ],
    is_sample: false,
    created_at: daysAgo(0),
    updated_at: daysAgo(0),
  },
];

function listResponse(overrides: Partial<AdminInquiriesResponse> = {}): AdminInquiriesResponse {
  return {
    inquiries: SAMPLE_INQUIRIES,
    branches: [
      {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
      {
        id: 2,
        slug: "saipan-marpac",
        name: "Saipan Branch",
        territory_code: "MP",
        timezone: "Pacific/Saipan",
      },
    ],
    assignable_staff: [
      { id: 1, full_name: "Synthetic Super Admin" },
      { id: 2, full_name: "Synthetic Marketing Lead" },
    ],
    can_view_all_branches: true,
    meta: { page: 1, per_page: 25, total_count: 2, total_pages: 1, sort: "oldest", search: null },
    counts: {
      total: 2,
      open: 2,
      new: 1,
      assigned: 1,
      closed: 0,
      spam: 0,
      individual_team_requests: 1,
    },
    tab_counts: { mine: 1, unassigned: 1, all: 2 },
    ...overrides,
  };
}

const ME = { id: 1 };

function buildMockApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  const defaultMe: AdminMeResponse = {
    staff_user: {
      id: 1,
      clerk_user_id: "user_super_admin",
      email: "super-admin@example.test",
      full_name: "Synthetic Super Admin",
      active: true,
      status: "active",
      invited_at: null,
      mfa_required: true,
      mfa_verified_at: "2026-12-08T00:00:00Z",
      deactivated_at: null,
      roles: [fixtureAssignment("owner", { id: 1 })],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: true,
    mfa_verified: true,
    permitted_sections: ["dashboard", "inquiries"],
  };

  // Saves are kept, so the reload after a save shows them (as the API would).
  let rows = SAMPLE_INQUIRIES.map((row) => ({ ...row }));
  const keep = (updated: AdminInquiry) => {
    rows = rows.map((row) => (row.id === updated.id ? updated : row));
    return updated;
  };

  return {
    getMe: vi.fn().mockResolvedValue(defaultMe),
    // As the API: a topic filter only returns that topic.
    listInquiries: vi.fn().mockImplementation(async (filters?: { kind?: string }) =>
      listResponse({
        inquiries: rows.filter((row) => !filters?.kind || row.kind === filters.kind),
      }),
    ),
    getInquiry: vi.fn().mockResolvedValue({ inquiry: SAMPLE_INQUIRIES[0]! }),
    updateInquiry: vi.fn().mockImplementation(async (id, payload) => {
      const target = rows.find((item) => item.id === id) ?? rows[0]!;
      const assignee =
        payload.assigned_to_staff_user_id !== undefined
          ? payload.assigned_to_staff_user_id
          : target.assigned_to_staff_user_id;
      return {
        inquiry: keep({
          ...target,
          status: payload.status ?? target.status,
          closing_outcome: payload.closing_outcome ?? null,
          assigned_to_staff_user_id: assignee,
          assigned_to_staff_user_name:
            assignee === 2
              ? "Synthetic Marketing Lead"
              : assignee === 1
                ? "Synthetic Super Admin"
                : null,
        }),
        // As the API: queued only for someone else, newly given it, while Assigned.
        assignee_alert_queued:
          assignee !== null &&
          assignee !== 1 &&
          assignee !== target.assigned_to_staff_user_id &&
          (payload.status ?? target.status) === "assigned",
      };
    }),
    addInquiryNote: vi.fn().mockImplementation(async (id, body) => {
      const target = rows.find((item) => item.id === id)!;
      const note = {
        id: 50,
        body,
        source: "staff" as const,
        author_staff_user_id: 1,
        author_name: "Synthetic Super Admin",
        created_at: "2026-12-10T03:00:00Z",
      };
      return { note, inquiry: keep({ ...target, notes: [...target.notes, note] }) };
    }),
    printInquiryHandoff: vi.fn().mockImplementation(async (id) => {
      const t = SAMPLE_INQUIRIES.find((item) => item.id === id)!;
      return {
        handoff: {
          public_reference: t.public_reference,
          kind_label: t.kind_label,
          assigned_team_label: t.assigned_team_label,
          branch_name: t.branch_name,
          contact_name: t.contact_name,
          organization_name: t.organization_name,
          contact_email: t.contact_email,
          contact_phone: t.contact_phone,
          details_json: t.details_json,
          message: t.message,
          assigned_to_staff_user_name: t.assigned_to_staff_user_name,
          created_at: t.created_at,
          printed_at: "2026-12-10T03:00:00Z",
          printed_by: "Synthetic Super Admin",
        },
      };
    }),
    ...overrides,
  } as unknown as AdminApiClient;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  document.body.classList.remove("printing-handoff");
  vi.restoreAllMocks();
});

const selectIn = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

describe("InquiriesView (slice I1)", () => {
  it("shows plain status words, how long each open inquiry has waited, and opens it with reply and call links", async () => {
    const api = buildMockApi();
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);

    const row = await screen.findByTestId("inquiry-row-101");
    expect(within(row).getByText("New")).toBeTruthy();
    expect(within(row).queryByText("NEW")).toBeNull();
    expect(screen.getByTestId("inquiry-age-101").textContent).toBe("3 days old");
    expect(screen.getByTestId("inquiry-age-102").textContent).toBe("Less than a day old");
    expect(within(row).getByTestId("individual-team-badge")).toBeTruthy();
    expect(within(row).getByText("Nobody has it yet", { exact: false })).toBeTruthy();
    // Open work comes first by default, oldest first.
    expect(api.listInquiries).toHaveBeenCalledWith(
      expect.objectContaining({ status: "open", assigned_to: "", q: "", sort: "" }),
    );
    expect(selectIn("Order").value).toBe("oldest");

    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    const panel = await screen.findByTestId("inquiry-detail-panel-101");
    // The detail opens right under its own row.
    expect(row.contains(panel)).toBe(true);
    const reply = within(panel).getByTestId("inquiry-email-101") as HTMLAnchorElement;
    expect(reply.getAttribute("href")).toBe(
      "mailto:coach@example.test?subject=Re%3A%20your%20Ambros%20inquiry%20(INQ-20261209-SPN101)",
    );
    expect(within(panel).getByTestId("inquiry-call-101").getAttribute("href")).toBe(
      "tel:+16700000201",
    );
    expect(within(panel).getByText(/for one sports team/)).toBeTruthy();
    expect(within(panel).getByText("One sports team")).toBeTruthy();
    // No developer words left on the screen.
    for (const jargon of [/Triage/, /Audit log recorded/, /Encrypted/, /Inquiry Door/, /Oceania/]) {
      expect(screen.queryByText(jargon)).toBeNull();
    }
  });

  it("searches on the server and keeps the search, tab and status in the address", async () => {
    const api = buildMockApi();
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    await screen.findByTestId("inquiry-row-101");

    fireEvent.change(screen.getByLabelText("Find an inquiry"), {
      target: { value: "  zephyrine  " },
    });
    fireEvent.click(screen.getByTestId("inquiry-search-submit"));
    await waitFor(() =>
      expect(api.listInquiries).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "zephyrine", page: 1 }),
      ),
    );
    expect(window.location.search).toContain("inq_q=zephyrine");

    fireEvent.click(screen.getByRole("tab", { name: /Mine/ }));
    await waitFor(() =>
      expect(api.listInquiries).toHaveBeenLastCalledWith(
        expect.objectContaining({ assigned_to: "me", q: "zephyrine" }),
      ),
    );
    expect(window.location.search).toContain("inq_tab=mine");
    expect(screen.getByRole("tab", { name: /Unassigned/ }).textContent).toContain("1");

    fireEvent.change(selectIn("Show"), { target: { value: "spam" } });
    await waitFor(() =>
      expect(api.listInquiries).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "spam" }),
      ),
    );
    expect(window.location.search).toContain("inq_status=spam");

    fireEvent.click(screen.getByTestId("inquiry-search-clear"));
    await waitFor(() =>
      expect(api.listInquiries).toHaveBeenLastCalledWith(expect.objectContaining({ q: "" })),
    );
    expect(window.location.search).not.toContain("inq_q=");
  });

  it("says when nothing matches a search, and when only the newest inquiries were searched", async () => {
    const api = buildMockApi({
      listInquiries: vi.fn().mockResolvedValue(
        listResponse({
          inquiries: [],
          meta: {
            page: 1,
            per_page: 25,
            total_count: 0,
            total_pages: 1,
            search: { query: "nobody", scan_limit: 2000, limited: true },
          },
        }),
      ),
    });
    window.history.replaceState(null, "", "/?inq_q=nobody");
    render(<InquiriesView api={api} />);
    expect((await screen.findByTestId("inquiries-empty-state")).textContent).toContain(
      'No inquiries match "nobody"',
    );
    expect(screen.getByTestId("inquiries-search-limited").textContent).toContain("newest 2,000");
  });

  it("moves New to Assigned when someone is chosen, saves both, and says the person was emailed", async () => {
    const api = buildMockApi();
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    await screen.findByTestId("inquiry-row-101");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    const panel = await screen.findByTestId("inquiry-detail-panel-101");

    expect((within(panel).getByTestId("inquiry-save-btn-101") as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(within(panel).getByLabelText("Who has it"), { target: { value: "2" } });
    expect((within(panel).getByLabelText("Where it stands") as HTMLSelectElement).value).toBe(
      "assigned",
    );

    fireEvent.click(within(panel).getByTestId("inquiry-save-btn-101"));
    await waitFor(() =>
      expect(api.updateInquiry).toHaveBeenCalledWith(101, {
        status: "assigned",
        assigned_to_staff_user_id: 2,
        closing_outcome: null,
      }),
    );
    expect((await screen.findByTestId("inquiry-save-feedback-101")).textContent).toBe(
      "Saved. We'll email Synthetic Marketing Lead to let them know.",
    );

    // "Give it to me" is one tap: it saves straight away, sending only the person.
    fireEvent.click(within(panel).getByTestId("inquiry-take-101"));
    await waitFor(() =>
      expect(api.updateInquiry).toHaveBeenLastCalledWith(101, { assigned_to_staff_user_id: 1 }),
    );
    expect((await within(panel).findByTestId("inquiry-save-feedback-101")).textContent).toBe(
      "It's yours now.",
    );
    expect((within(panel).getByLabelText("Who has it") as HTMLSelectElement).value).toBe("1");
    expect(within(panel).queryByTestId("inquiry-take-101")).toBeNull();
  });

  it("closes with an outcome (Approved and Declined only for sponsorships)", async () => {
    const api = buildMockApi();
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    await screen.findByTestId("inquiry-row-101");

    fireEvent.click(screen.getByTestId("inquiry-toggle-102"));
    const bulk = await screen.findByTestId("inquiry-detail-panel-102");
    fireEvent.change(within(bulk).getByLabelText("Where it stands"), {
      target: { value: "closed" },
    });
    const bulkOutcome = within(bulk).getByLabelText("How did it end?") as HTMLSelectElement;
    expect(Array.from(bulkOutcome.options).map((o) => o.textContent)).toEqual([
      "Done",
      "Referred to someone else",
    ]);
    fireEvent.click(within(bulk).getByTestId("inquiry-save-btn-102"));
    await waitFor(() =>
      expect(api.updateInquiry).toHaveBeenCalledWith(102, {
        status: "closed",
        assigned_to_staff_user_id: 1,
        closing_outcome: "done",
      }),
    );

    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    const sponsorship = await screen.findByTestId("inquiry-detail-panel-101");
    fireEvent.change(within(sponsorship).getByLabelText("Where it stands"), {
      target: { value: "closed" },
    });
    const options = Array.from(
      (within(sponsorship).getByLabelText("How did it end?") as HTMLSelectElement).options,
    ).map((o) => o.textContent);
    expect(options).toEqual(["Done", "Approved", "Declined", "Referred to someone else"]);
  });

  it("shows a refused save in plain words, never the raw server text", async () => {
    const api = buildMockApi({
      updateInquiry: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message: "Choose who has it before marking it Assigned.",
        }),
      ),
      listInquiries: vi
        .fn()
        .mockResolvedValueOnce(listResponse())
        .mockRejectedValueOnce(
          new AdminApiError({
            status: 500,
            error: "internal",
            code: "x",
            message: "PG::Error relation_missing",
          }),
        ),
    });
    render(<InquiriesView api={api} />);
    await screen.findByTestId("inquiry-row-101");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    const panel = await screen.findByTestId("inquiry-detail-panel-101");
    fireEvent.change(within(panel).getByLabelText("Where it stands"), {
      target: { value: "spam" },
    });
    fireEvent.click(within(panel).getByTestId("inquiry-save-btn-101"));
    expect(
      await within(panel).findByText("Choose who has it before marking it Assigned."),
    ).toBeTruthy();

    fireEvent.change(selectIn("Topic"), { target: { value: "general" } });
    expect(
      await screen.findByText("Something went wrong on our side. Wait a minute and try again."),
    ).toBeTruthy();
    expect(screen.queryByText(/PG::Error/)).toBeNull();
  });

  it("adds notes to a timeline that keeps who wrote each one", async () => {
    const api = buildMockApi();
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    await screen.findByTestId("inquiry-row-102");
    fireEvent.click(screen.getByTestId("inquiry-toggle-102"));
    const panel = await screen.findByTestId("inquiry-detail-panel-102");
    expect(within(panel).getByText(/From the old notes box/)).toBeTruthy();

    const addButton = within(panel).getByTestId("inquiry-add-note-102") as HTMLButtonElement;
    expect(addButton.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Add a note"), {
      target: { value: "Sent the price list." },
    });
    fireEvent.click(addButton);
    await waitFor(() =>
      expect(api.addInquiryNote).toHaveBeenCalledWith(102, "Sent the price list."),
    );
    const timeline = await within(panel).findByTestId("inquiry-notes-102");
    await waitFor(() => expect(within(timeline).getAllByRole("listitem")).toHaveLength(2));
    expect(within(timeline).getByText("Sent the price list.")).toBeTruthy();
    expect(within(timeline).getByText(/Synthetic Super Admin/)).toBeTruthy();
    expect((within(panel).getByLabelText("Add a note") as HTMLTextAreaElement).value).toBe("");
  });

  it("prints a handoff summary for a sales rep, through the API that records the print", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {
      expect(document.body.classList.contains("printing-handoff")).toBe(true);
    });
    const api = buildMockApi();
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    await screen.findByTestId("inquiry-row-101");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    fireEvent.click(await screen.findByTestId("inquiry-print-101"));

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(api.printInquiryHandoff).toHaveBeenCalledWith(101);
    const summary = screen.getByTestId("inquiry-handoff");
    expect(summary.textContent).toContain("Synthetic Coach");
    expect(summary.textContent).toContain("coach@example.test");
    expect(summary.textContent).toContain("Single team uniform sponsorship");
    expect(summary.parentElement).toBe(document.body);
    // print() returning is not the end of printing (Safari and iOS return before the sheet is
    // drawn): the page stays set to print only the summary until afterprint.
    expect(document.body.classList.contains("printing-handoff")).toBe(true);
    fireEvent(window, new Event("afterprint"));
    await waitFor(() => expect(screen.queryByTestId("inquiry-handoff")).toBeNull());
    expect(document.body.classList.contains("printing-handoff")).toBe(false);
  });

  it("puts the page back if the inquiry closes while printing", async () => {
    vi.spyOn(window, "print").mockImplementation(() => {});
    render(<InquiriesView api={buildMockApi()} me={{ staff_user: ME }} />);
    await screen.findByTestId("inquiry-row-101");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    fireEvent.click(await screen.findByTestId("inquiry-print-101"));
    await screen.findByTestId("inquiry-handoff");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    expect(document.body.classList.contains("printing-handoff")).toBe(false);
    expect(screen.queryByTestId("inquiry-handoff")).toBeNull();
  });

  it("ignores a slow answer for an older search", async () => {
    let releaseOld: (value: AdminInquiriesResponse) => void = () => {};
    const listInquiries = vi
      .fn()
      .mockResolvedValueOnce(listResponse())
      .mockImplementationOnce(() => new Promise((resolve) => (releaseOld = resolve)))
      .mockResolvedValueOnce(listResponse({ inquiries: [SAMPLE_INQUIRIES[1]!] }));
    render(<InquiriesView api={buildMockApi({ listInquiries })} />);
    await screen.findByTestId("inquiry-row-101");

    fireEvent.change(screen.getByLabelText("Find an inquiry"), { target: { value: "coach" } });
    fireEvent.click(screen.getByTestId("inquiry-search-submit"));
    expect(await screen.findByTestId("inquiries-refreshing")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Find an inquiry"), { target: { value: "host" } });
    fireEvent.click(screen.getByTestId("inquiry-search-submit"));
    await waitFor(() => expect(screen.queryByTestId("inquiry-row-101")).toBeNull());

    releaseOld(listResponse({ inquiries: [SAMPLE_INQUIRIES[0]!] }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("inquiry-row-101")).toBeNull();
    expect(screen.getByTestId("inquiry-row-102")).toBeTruthy();
  });

  it("keeps a person who was switched off in the list, and still saves the status", async () => {
    const api = buildMockApi({
      listInquiries: vi.fn().mockResolvedValue(
        listResponse({
          inquiries: [
            {
              ...SAMPLE_INQUIRIES[1]!,
              assigned_to_staff_user_id: 9,
              assigned_to_staff_user_name: "Synthetic Former Staff",
              notes: undefined as unknown as AdminInquiry["notes"],
            },
          ],
        }),
      ),
    });
    render(<InquiriesView api={api} />);
    fireEvent.click(await screen.findByTestId("inquiry-toggle-102"));
    const panel = await screen.findByTestId("inquiry-detail-panel-102");
    const who = within(panel).getByLabelText("Who has it") as HTMLSelectElement;
    expect(who.value).toBe("9");
    expect(who.selectedOptions[0]!.textContent).toBe("Synthetic Former Staff (no longer active)");
    // A missing notes list doesn't break the panel.
    expect(within(panel).getByText("No notes yet.")).toBeTruthy();

    // Changing only the status saves, and keeps them on it (the API skips the check for them).
    fireEvent.change(within(panel).getByLabelText("Where it stands"), {
      target: { value: "closed" },
    });
    fireEvent.click(within(panel).getByTestId("inquiry-save-btn-102"));
    await waitFor(() =>
      expect(api.updateInquiry).toHaveBeenCalledWith(102, {
        status: "closed",
        assigned_to_staff_user_id: 9,
        closing_outcome: "done",
      }),
    );
    expect((await within(panel).findByTestId("inquiry-save-feedback-102")).textContent).toBe(
      "Saved.",
    );
  });

  it("refreshes with the filters on screen when a note finishes saving later", async () => {
    let finishNote: () => void = () => {};
    const base = buildMockApi();
    const api = buildMockApi({
      addInquiryNote: vi.fn().mockImplementation(
        (id: number, body: string) =>
          new Promise((resolve) => {
            finishNote = () => resolve(base.addInquiryNote(id, body));
          }),
      ),
    });
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    fireEvent.click(await screen.findByTestId("inquiry-toggle-102"));
    const panel = await screen.findByTestId("inquiry-detail-panel-102");
    const box = within(panel).getByLabelText("Add a note") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Called back." } });
    fireEvent.click(within(panel).getByTestId("inquiry-add-note-102"));
    // The box is read-only while the note sends, so nothing typed now can be lost.
    await waitFor(() => expect(box.readOnly).toBe(true));

    fireEvent.change(selectIn("Topic"), { target: { value: "bulk_event" } });
    await waitFor(() =>
      expect(api.listInquiries).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "bulk_event" }),
      ),
    );
    const callsBefore = (api.listInquiries as ReturnType<typeof vi.fn>).mock.calls.length;
    finishNote();
    await waitFor(() =>
      expect((api.listInquiries as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
        callsBefore + 1,
      ),
    );
    expect(api.listInquiries).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "bulk_event" }),
    );
    expect(box.value).toBe("");
  });

  it("doesn't pin a row into another topic when its note finishes saving after the switch", async () => {
    let finishNote: () => void = () => {};
    const base = buildMockApi();
    const api = buildMockApi({
      listInquiries: base.listInquiries,
      addInquiryNote: vi.fn().mockImplementation(
        (id: number, body: string) =>
          new Promise((resolve) => {
            finishNote = () => resolve(base.addInquiryNote(id, body));
          }),
      ),
    });
    render(<InquiriesView api={api} me={{ staff_user: ME }} />);
    fireEvent.click(await screen.findByTestId("inquiry-toggle-102"));
    const panel = await screen.findByTestId("inquiry-detail-panel-102");
    fireEvent.change(within(panel).getByLabelText("Add a note"), {
      target: { value: "Late note" },
    });
    fireEvent.click(within(panel).getByTestId("inquiry-add-note-102"));

    fireEvent.change(selectIn("Topic"), { target: { value: "sponsorship" } });
    await waitFor(() => expect(screen.queryByTestId("inquiry-row-102")).toBeNull());
    expect(screen.getByTestId("inquiry-row-101")).toBeTruthy();

    finishNote();
    await waitFor(() => expect(api.addInquiryNote).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByTestId("inquiry-row-102")).toBeNull();
  });

  it("keeps a note-only draft without old choices, so reopening shows who has it now", async () => {
    let teammateAssigned = false;
    const listInquiries = vi.fn().mockImplementation(async () =>
      listResponse({
        inquiries: teammateAssigned
          ? [
              {
                ...SAMPLE_INQUIRIES[0]!,
                status: "assigned",
                assigned_to_staff_user_id: 2,
                assigned_to_staff_user_name: "Synthetic Marketing Lead",
              },
              SAMPLE_INQUIRIES[1]!,
            ]
          : SAMPLE_INQUIRIES,
      }),
    );
    render(<InquiriesView api={buildMockApi({ listInquiries })} me={{ staff_user: ME }} />);
    fireEvent.click(await screen.findByTestId("inquiry-toggle-101"));
    let panel = await screen.findByTestId("inquiry-detail-panel-101");
    fireEvent.change(within(panel).getByLabelText("Add a note"), {
      target: { value: "Only a note" },
    });
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));

    // A teammate gives it to someone; the list reloads.
    teammateAssigned = true;
    fireEvent.change(selectIn("Order"), { target: { value: "newest" } });
    await waitFor(() =>
      expect(screen.getByTestId("inquiry-row-101").textContent).toContain(
        "With Synthetic Marketing Lead",
      ),
    );

    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    panel = await screen.findByTestId("inquiry-detail-panel-101");
    expect((within(panel).getByLabelText("Who has it") as HTMLSelectElement).value).toBe("2");
    expect((within(panel).getByLabelText("Where it stands") as HTMLSelectElement).value).toBe(
      "assigned",
    );
    expect((within(panel).getByTestId("inquiry-save-btn-101") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((within(panel).getByLabelText("Add a note") as HTMLTextAreaElement).value).toBe(
      "Only a note",
    );
  });

  it("keeps unsaved choices and note text when a row is closed and opened again", async () => {
    render(<InquiriesView api={buildMockApi()} me={{ staff_user: ME }} />);
    fireEvent.click(await screen.findByTestId("inquiry-toggle-101"));
    let panel = await screen.findByTestId("inquiry-detail-panel-101");
    fireEvent.change(within(panel).getByLabelText("Where it stands"), {
      target: { value: "spam" },
    });
    fireEvent.change(within(panel).getByLabelText("Add a note"), {
      target: { value: "Half-written note" },
    });
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    expect(screen.queryByTestId("inquiry-detail-panel-101")).toBeNull();
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    panel = await screen.findByTestId("inquiry-detail-panel-101");
    expect((within(panel).getByLabelText("Where it stands") as HTMLSelectElement).value).toBe(
      "spam",
    );
    expect((within(panel).getByLabelText("Add a note") as HTMLTextAreaElement).value).toBe(
      "Half-written note",
    );
  });

  it("says so when the browser refuses to print", async () => {
    vi.spyOn(window, "print").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<InquiriesView api={buildMockApi()} me={{ staff_user: ME }} />);
    fireEvent.click(await screen.findByTestId("inquiry-toggle-101"));
    fireEvent.click(await screen.findByTestId("inquiry-print-101"));
    expect(await screen.findByText("That didn't print. Try again.")).toBeTruthy();
    expect(document.body.classList.contains("printing-handoff")).toBe(false);
  });

  it("Back with an unsent note, then Keep editing, puts back the search in the field and the address", async () => {
    window.history.replaceState(null, "", "/?section=inquiries");
    render(
      <AdminShell
        isLoaded
        isSignedIn
        userEmail="super-admin@example.test"
        api={buildMockApi()}
        onSignOut={vi.fn()}
      />,
    );
    await screen.findByTestId("inquiry-row-101");
    fireEvent.change(screen.getByLabelText("Find an inquiry"), { target: { value: "coach" } });
    fireEvent.click(screen.getByTestId("inquiry-search-submit"));
    await waitFor(() => expect(window.location.search).toContain("inq_q=coach"));
    fireEvent.click(await screen.findByTestId("inquiry-toggle-101"));
    const panel = await screen.findByTestId("inquiry-detail-panel-101");
    fireEvent.change(within(panel).getByLabelText("Add a note"), {
      target: { value: "Not sent yet" },
    });

    act(() => {
      window.history.pushState(null, "", "/?section=dashboard");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const prompt = await screen.findByRole("alertdialog");
    fireEvent.click(within(prompt).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    expect(window.location.search).toContain("section=inquiries");
    expect(window.location.search).toContain("inq_q=coach");
    expect((screen.getByLabelText("Find an inquiry") as HTMLInputElement).value).toBe("coach");
    expect((within(panel).getByLabelText("Add a note") as HTMLTextAreaElement).value).toBe(
      "Not sent yet",
    );
  });

  it("drops the one-team filter for topics where it doesn't apply, in the address too", async () => {
    window.history.replaceState(null, "", "/?inq_kind=general&inq_team_only=true");
    const api = buildMockApi();
    render(<InquiriesView api={api} />);
    await screen.findByTestId("inquiries-empty-state");
    expect(api.listInquiries).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "general", individual_team_only: false }),
    );
    expect(window.location.search).not.toContain("inq_team_only");

    fireEvent.change(selectIn("Topic"), { target: { value: "sponsorship" } });
    fireEvent.click(screen.getByTestId("individual-team-filter-toggle"));
    await waitFor(() => expect(window.location.search).toContain("inq_team_only=true"));
    fireEvent.change(selectIn("Topic"), { target: { value: "new_account" } });
    await waitFor(() => expect(window.location.search).not.toContain("inq_team_only"));
    expect(api.listInquiries).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "new_account", individual_team_only: false }),
    );
  });

  it("opens the inquiry an alert email links to (?inquiry=<id>), fetching it when it isn't on the page", async () => {
    window.history.replaceState(null, "", "/?section=inquiries&inquiry=102");
    const onPage = buildMockApi();
    render(<InquiriesView api={onPage} />);
    expect(await screen.findByTestId("inquiry-detail-panel-102")).toBeTruthy();
    expect(onPage.getInquiry).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("inquiry")).toBeNull();
    cleanup();

    const elsewhere: AdminInquiry = {
      ...SAMPLE_INQUIRIES[0]!,
      id: 777,
      public_reference: "INQ-20261201-OLD777",
    };
    window.history.replaceState(null, "", "/?section=inquiries&inquiry=777");
    const offPage = buildMockApi({
      getInquiry: vi.fn().mockResolvedValue({ inquiry: elsewhere }),
      updateInquiry: vi.fn().mockImplementation(async (_id, payload) => ({
        inquiry: { ...elsewhere, status: payload.status },
      })),
    });
    render(<InquiriesView api={offPage} />);
    const panel = await screen.findByTestId("inquiry-detail-panel-777");
    expect(offPage.getInquiry).toHaveBeenCalledWith(777);

    // Saving reloads the page of inquiries; the linked one stays, with its "Saved" message.
    fireEvent.change(within(panel).getByLabelText("Where it stands"), {
      target: { value: "spam" },
    });
    fireEvent.click(screen.getByTestId("inquiry-save-btn-777"));
    await waitFor(() => expect(offPage.listInquiries).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("inquiry-save-feedback-777")).toBeTruthy();
    expect(screen.getByTestId("inquiry-row-777")).toBeTruthy();
    expect(screen.getByTestId("inquiry-detail-panel-777")).toBeTruthy();
  });

  it.each([
    [403, "forbidden", "insufficient_permission"],
    [404, "not_found", "inquiry_not_found"],
  ])("says plainly when a linked inquiry answers %i", async (status, error, code) => {
    window.history.replaceState(null, "", "/?section=inquiries&inquiry=888");
    const api = buildMockApi({
      getInquiry: vi
        .fn()
        .mockRejectedValue(new AdminApiError({ status, error, code, message: "raw server words" })),
    });
    render(<InquiriesView api={api} />);
    expect(
      await screen.findByText(
        "That inquiry couldn't be opened. It may have been removed, or it's for an island you don't look after.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("raw server words")).toBeNull();
    expect(screen.getByTestId("inquiry-row-101")).toBeTruthy();
  });

  it("locks the island for one-island staff without a double fetch, and hides Inquiries from HR", async () => {
    window.history.replaceState(null, "", "/?inq_branch=1");
    const listInquiriesSpy = vi.fn().mockResolvedValue(
      listResponse({
        inquiries: [SAMPLE_INQUIRIES[0]!],
        branches: [
          {
            id: 2,
            slug: "saipan-marpac",
            name: "Saipan Branch",
            territory_code: "MP",
            timezone: "Pacific/Saipan",
          },
        ],
        assignable_staff: [{ id: 3, full_name: "Synthetic Saipan Manager" }],
        can_view_all_branches: false,
      }),
    );
    render(
      <InquiriesView
        api={buildMockApi({ listInquiries: listInquiriesSpy })}
        me={{ permissions: permissionMap({ inquiries: branchScope(2) }) }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("branch-scope-locked-badge").textContent).toContain(
        "Saipan Branch",
      );
    });
    expect(screen.queryByLabelText(/^Island$/)).toBeNull();
    expect(listInquiriesSpy).toHaveBeenCalledTimes(1);
    expect(listInquiriesSpy).toHaveBeenCalledWith({
      status: "open",
      kind: "",
      branch_id: "",
      individual_team_only: false,
      assigned_to: "",
      q: "",
      sort: "",
      page: 1,
    });
    expect(window.location.search).not.toContain("inq_branch=");

    cleanup();
    const hrApi = buildMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 4,
          clerk_user_id: "user_hr",
          email: "hr@example.test",
          full_name: "Synthetic HR Manager",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: true,
          mfa_verified_at: "2026-12-08T00:00:00Z",
          deactivated_at: null,
          roles: [fixtureAssignment("hr", { id: 4 })],
          created_at: "2026-12-08T00:00:00Z",
          updated_at: "2026-12-08T00:00:00Z",
        },
        mfa_required: true,
        mfa_verified: true,
        permitted_sections: ["dashboard", "careers", "applications"],
      }),
    });
    render(
      <AdminShell
        isLoaded
        isSignedIn
        userEmail="hr@example.test"
        api={hrApi}
        onSignOut={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Careers" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Inquiries" })).toBeNull();
  });

  it("pages with Previous and Next and keeps ?inq_page= in the address", async () => {
    const listInquiriesMock = vi.fn().mockImplementation(async (filters) => {
      const currentPage = filters?.page ?? 1;
      return listResponse({
        inquiries: currentPage === 1 ? [SAMPLE_INQUIRIES[0]!] : [SAMPLE_INQUIRIES[1]!],
        meta: { page: currentPage, per_page: 1, total_count: 2, total_pages: 2 },
      });
    });
    render(<InquiriesView api={buildMockApi({ listInquiries: listInquiriesMock })} />);

    await screen.findByTestId("inquiry-row-101");
    expect(screen.getByTestId("inquiries-pagination").textContent).toContain("Page 1 of 2");
    expect((screen.getByTestId("inquiries-pagination-prev") as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByTestId("inquiries-pagination-next"));
    await screen.findByTestId("inquiry-row-102");
    expect(window.location.search).toContain("inq_page=2");
    expect(listInquiriesMock).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));

    fireEvent.click(screen.getByTestId("inquiries-pagination-prev"));
    await screen.findByTestId("inquiry-row-101");
    expect(window.location.search).not.toContain("inq_page=");
  });

  it("lets people who can only look read an inquiry but not change it or add notes", async () => {
    const none = { all: false, branch_ids: [], pickup_store_ids: [] };
    render(
      <InquiriesView
        api={buildMockApi()}
        me={{
          permissions: {
            inquiries: {
              view: { all: true, branch_ids: [], pickup_store_ids: [] },
              manage: { ...none, branch_ids: [2] },
            },
          },
        }}
      />,
    );

    await screen.findByTestId("inquiry-row-101");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    expect(
      ((await screen.findByTestId("inquiry-triage-fields-101")) as HTMLFieldSetElement).disabled,
    ).toBe(false);
    fireEvent.click(screen.getByTestId("inquiry-toggle-102"));
    expect(
      ((await screen.findByTestId("inquiry-triage-fields-102")) as HTMLFieldSetElement).disabled,
    ).toBe(true);
    expect(screen.queryByTestId("inquiry-add-note-102")).toBeNull();
    expect(screen.queryByTestId("inquiry-save-btn-102")).toBeNull();
    // Reading and printing still work.
    expect(screen.getByTestId("inquiry-print-102")).toBeTruthy();
  });
});

describe("inquiry words", () => {
  it("words the age plainly and builds a reply link with the reference", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(ageWords(ageInDays("2026-12-10T08:00:00Z", now))).toBe("Less than a day old");
    expect(ageWords(ageInDays("2026-12-09T08:00:00Z", now))).toBe("1 day old");
    expect(ageWords(ageInDays("2026-12-08T11:00:00Z", now))).toBe("2 days old");
    expect(replyHref({ contact_email: "not an email", public_reference: "INQ-1" })).toBeNull();
  });
});
