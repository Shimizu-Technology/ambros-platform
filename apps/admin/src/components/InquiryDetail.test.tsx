// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AdminApiClient } from "../lib/api";
import type { AdminInquiry } from "../types/admin";
import { InquiryDetail } from "./InquiryDetail";

// LC-19: how long an inquiry's details are kept, the legal hold that keeps them longer, and an
// inquiry whose details were removed after 24 months.

const CLOSED: AdminInquiry = {
  id: 301,
  public_reference: "INQ-20261212-LC1901",
  kind: "general",
  kind_label: "General Island Inquiry",
  assigned_team: "island_desk",
  assigned_team_label: "Island Desk",
  branch_id: 1,
  branch_slug: "guam-hq",
  branch_name: "Guam Headquarters",
  contact_name: "Synthetic Buyer",
  contact_email: "buyer@example.test",
  contact_phone: null,
  organization_name: null,
  message: "Synthetic question.",
  details_json: {},
  attested_21_plus: false,
  is_individual_team_request: false,
  status: "closed",
  closing_outcome: "done",
  closed_at: "2026-12-12T00:00:00Z",
  details_removed_after: "2028-12-12T00:00:00Z",
  anonymized_at: null,
  legal_hold: false,
  legal_hold_at: null,
  legal_hold_reason: null,
  assigned_to_staff_user_id: null,
  assigned_to_staff_user_name: null,
  notes: [],
  is_sample: false,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-12T00:00:00Z",
};

function renderDetail(inquiry: AdminInquiry, api: Partial<AdminApiClient> = {}) {
  const onUpdated = vi.fn();
  render(
    <InquiryDetail
      api={api as AdminApiClient}
      inquiry={inquiry}
      canManage
      assignableStaff={[]}
      onUpdated={onUpdated}
    />,
  );
  return onUpdated;
}

afterEach(() => cleanup());

describe("InquiryDetail retention and legal hold (LC-19)", () => {
  it("says when a closed inquiry's details go, and puts it on hold with a reason", async () => {
    const held: AdminInquiry = {
      ...CLOSED,
      legal_hold: true,
      legal_hold_at: "2026-12-12T01:00:00Z",
      legal_hold_reason: "Synthetic lawyer's letter",
      details_removed_after: null,
    };
    const updateInquiry = vi.fn().mockResolvedValue({ inquiry: held });
    const onUpdated = renderDetail(CLOSED, { updateInquiry });

    expect(screen.getByTestId("inquiry-retention-301").textContent).toBe(
      "Its contact details, message and notes will be removed on Dec 12, 2028, 24 months after it was closed.",
    );
    const button = screen.getByTestId("inquiry-hold-btn-301") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason for a legal hold"), {
      target: { value: "Synthetic lawyer's letter" },
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(updateInquiry).toHaveBeenCalledWith(301, {
        legal_hold: true,
        legal_hold_reason: "Synthetic lawyer's letter",
      }),
    );
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(held));
  });

  it("shows a held inquiry and releases the hold", async () => {
    const held: AdminInquiry = {
      ...CLOSED,
      legal_hold: true,
      legal_hold_at: "2026-12-12T01:00:00Z",
      legal_hold_reason: "Synthetic records request",
      details_removed_after: null,
    };
    const updateInquiry = vi.fn().mockResolvedValue({ inquiry: CLOSED });
    renderDetail(held, { updateInquiry });
    expect(screen.getByTestId("inquiry-retention-301").textContent).toBe(
      "On legal hold since Dec 12, 2026 (Synthetic records request). Its details stay until the hold is released.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Release the legal hold" }));
    await waitFor(() =>
      expect(updateInquiry).toHaveBeenCalledWith(301, {
        legal_hold: false,
        legal_hold_reason: null,
      }),
    );
  });

  it("shows an inquiry whose details were removed, with nothing to reply to, print or add", () => {
    renderDetail({
      ...CLOSED,
      contact_name: null,
      contact_email: null,
      message: null,
      anonymized_at: "2028-12-13T00:00:00Z",
      details_removed_after: null,
    });
    expect(screen.getByTestId("inquiry-cleared-301").textContent).toContain(
      "We removed this inquiry's contact details, message and notes on Dec 13, 2028",
    );
    expect(screen.queryByText("Reply by email")).toBeNull();
    expect(screen.queryByText("Print for a sales rep")).toBeNull();
    expect(screen.queryByText("Add note")).toBeNull();
    expect((screen.getByTestId("inquiry-triage-fields-301") as HTMLFieldSetElement).disabled).toBe(
      true,
    );
  });

  it("says the details are gone before mentioning a hold placed on a cleared inquiry", () => {
    renderDetail({
      ...CLOSED,
      contact_name: null,
      contact_email: null,
      message: null,
      anonymized_at: "2028-12-13T00:00:00Z",
      details_removed_after: null,
      legal_hold: true,
      legal_hold_at: "2029-01-05T00:00:00Z",
      legal_hold_reason: "Synthetic records request",
    });
    expect(screen.getByTestId("inquiry-retention-301").textContent).toBe(
      "Its details are already removed. A legal hold has been on what's left of the record since Jan 5, 2029 (Synthetic records request).",
    );
  });

  it("uses the configured retention period and doesn't let a hold overlap a save", async () => {
    let finish: (value: { inquiry: AdminInquiry }) => void = () => {};
    const updateInquiry = vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderDetail({ ...CLOSED, retention_months: 36 }, { updateInquiry });
    expect(screen.getByTestId("inquiry-retention-301").textContent).toContain(
      "36 months after it was closed",
    );
    fireEvent.change(screen.getByLabelText("Reason for a legal hold"), {
      target: { value: "Synthetic letter" },
    });
    fireEvent.click(screen.getByTestId("inquiry-hold-btn-301"));
    await waitFor(() =>
      expect(
        (screen.getByTestId("inquiry-triage-fields-301") as HTMLFieldSetElement).disabled,
      ).toBe(true),
    );
    finish({ inquiry: CLOSED });
    await waitFor(() =>
      expect(
        (screen.getByTestId("inquiry-triage-fields-301") as HTMLFieldSetElement).disabled,
      ).toBe(false),
    );
  });

  it("keeps a note and a save from overlapping, in both directions", async () => {
    let finishNote: (value: { inquiry: AdminInquiry }) => void = () => {};
    let finishSave: (value: { inquiry: AdminInquiry }) => void = () => {};
    const addInquiryNote = vi
      .fn()
      .mockReturnValue(new Promise((resolve) => (finishNote = resolve)));
    const updateInquiry = vi.fn().mockReturnValue(new Promise((resolve) => (finishSave = resolve)));
    const open = { ...CLOSED, status: "new" as const, closing_outcome: null };
    renderDetail(open, { addInquiryNote, updateInquiry });
    const triage = () => screen.getByTestId("inquiry-triage-fields-301") as HTMLFieldSetElement;
    const noteButton = () => screen.getByTestId("inquiry-add-note-301") as HTMLButtonElement;

    // A note on its way locks the triage fields (Save and Give it to me) and the hold.
    fireEvent.change(screen.getByLabelText("Add a note"), { target: { value: "Called back." } });
    fireEvent.click(noteButton());
    await waitFor(() => expect(triage().disabled).toBe(true));
    expect((screen.getByTestId("inquiry-hold-btn-301") as HTMLButtonElement).disabled).toBe(true);
    finishNote({ inquiry: open });
    await waitFor(() => expect(triage().disabled).toBe(false));

    // A save on its way locks Add note.
    fireEvent.change(screen.getByLabelText("Where it stands"), { target: { value: "spam" } });
    fireEvent.change(screen.getByLabelText("Add a note"), { target: { value: "Another note." } });
    fireEvent.click(screen.getByTestId("inquiry-save-btn-301"));
    await waitFor(() => expect(noteButton().disabled).toBe(true));
    finishSave({ inquiry: open });
    await waitFor(() => expect(noteButton().disabled).toBe(false));
    expect(addInquiryNote).toHaveBeenCalledTimes(1);
  });
});
