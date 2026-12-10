// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { NotificationRecipient, NotificationRecipientsResponse } from "../types/admin";
import { undersizedTargets } from "../test/touchTargets";
import { NotificationRecipientsView } from "./NotificationRecipientsView";

// A personal mail domain the screen must refuse (kept out of a full address for the hygiene check).
const PERSONAL_DOMAIN = "gmail.com";

const SALES: NotificationRecipient = {
  id: 1,
  alert_kind: "new_inquiry",
  team: "sales_accounts",
  team_label: "Sales & New Accounts",
  branch_id: 1,
  branch_name: "Guam",
  email: "sales@example.test",
  created_at: "2026-12-09T00:00:00Z",
};

function response(
  extra: Partial<NotificationRecipientsResponse> = {},
): NotificationRecipientsResponse {
  return {
    recipients: [SALES],
    branches: [
      { id: 1, name: "Guam", has_contact_email: true },
      { id: 2, name: "Saipan", has_contact_email: false },
    ],
    teams: [
      { key: "sales_accounts", label: "Sales & New Accounts" },
      { key: "island_desk", label: "Island Desk" },
    ],
    routes: {
      new_inquiry: [
        {
          branch_id: 1,
          branch_name: "Guam",
          groups: [
            {
              teams: ["Sales & New Accounts"],
              addresses: ["sales-lead@example.test"],
              source: "team_island",
              reason: "Set for this team on this island",
            },
            {
              teams: ["Island Desk"],
              addresses: ["guam-desk@example.test"],
              source: "island_contact",
              reason: "The island's contact email (from the Islands screen)",
            },
          ],
        },
      ],
      new_application: [
        {
          branch_id: 2,
          branch_name: "Saipan",
          groups: [
            {
              teams: [],
              addresses: [],
              source: "nobody",
              reason: "Nobody, so this email won't be sent",
            },
          ],
        },
      ],
    },
    problems: [],
    last_delivered_at: {},
    test_site: false,
    ...extra,
  };
}

/** A small in-memory server: the screen reloads the list after every add and remove. */
function setup(data = response(), overrides: Partial<AdminApiClient> = {}) {
  let recipients = [...data.recipients];
  const api = {
    listNotificationRecipients: vi.fn(async () => ({ ...data, recipients: [...recipients] })),
    createNotificationRecipient: vi.fn(async (input) => {
      const recipient: NotificationRecipient = {
        ...SALES,
        id: 9,
        alert_kind: input.alert_kind,
        team: input.team,
        team_label: input.team ? "Island Desk" : null,
        branch_id: input.branch_id,
        branch_name: input.branch_id ? "Saipan" : null,
        email: input.email,
      };
      recipients = [...recipients, recipient];
      return { recipient };
    }),
    deleteNotificationRecipient: vi.fn(async (id: number) => {
      recipients = recipients.filter((r) => r.id !== id);
      return {};
    }),
    sendNotificationTest: vi.fn().mockResolvedValue({ sent: true, test_site: false }),
    ...overrides,
  } as unknown as AdminApiClient;
  const onNavigate = vi.fn();
  render(<NotificationRecipientsView api={api} onNavigate={onNavigate} />);
  return { api, onNavigate };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const inquiryCard = () => screen.getByTestId("recipients-card-new_inquiry");
const applicationCard = () => screen.getByTestId("recipients-card-new_application");

describe("NotificationRecipientsView", () => {
  it("lists who gets each email in plain words, with 44px controls", async () => {
    setup();
    await screen.findByText("sales@example.test");
    expect(within(inquiryCard()).getByText("Step 1: Sales & New Accounts · Guam")).toBeTruthy();
    expect(within(applicationCard()).getByText(/Nobody added yet/)).toBeTruthy();
    expect(within(applicationCard()).queryByLabelText("Team")).toBeNull();
    expect(undersizedTargets(screen.getByTestId("notification-recipients"))).toEqual([]);
  });

  it("shows where each island's emails go now, with the reason, and the order in words", async () => {
    setup();
    const inquiries = await screen.findByTestId("routes-new_inquiry");
    const guam = within(inquiries).getByTestId("route-row");
    expect(within(guam).getByText("Guam")).toBeTruthy();
    expect(within(guam).getByText("guam-desk@example.test")).toBeTruthy();
    expect(
      within(guam).getByText("The island's contact email (from the Islands screen)"),
    ).toBeTruthy();
    const applications = screen.getByTestId("routes-new_application");
    expect(within(applications).getByText("Nobody, so this email won't be sent")).toBeTruthy();

    // The island's contact email sits before the every-team, every-island step for inquiries,
    // and last for applications, as the server routes them.
    const inquiryOrder = within(screen.getByTestId("route-order-new_inquiry")).getAllByRole(
      "listitem",
    );
    expect(inquiryOrder.map((li) => li.textContent)).toEqual([
      "Someone set for that team on that island.",
      "Someone set for that team on every island.",
      "Someone set for every team on that island.",
      "The island's contact email, from the Islands screen.",
      "Someone set for every team on every island.",
    ]);
    const applicationOrder = within(screen.getByTestId("route-order-new_application")).getAllByRole(
      "listitem",
    );
    expect(applicationOrder.at(-1)?.textContent).toBe(
      "The island's contact email, from the Islands screen.",
    );
  });

  it("offers no Open button when the record was deleted", async () => {
    setup(
      response({
        problems: [
          {
            id: 6,
            alert_kind: "new_application",
            subject_id: 9,
            reference: "APP-20261210-GONE01",
            branch_name: "Guam",
            problem_code: "record_gone",
            problem: "The inquiry or application was deleted before the email went out.",
            attempts: 0,
            created_at: "2026-12-10T01:00:00Z",
          },
        ],
      }),
    );
    const row = await screen.findByTestId("problem-row");
    expect(within(row).queryByRole("button", { name: "Open it" })).toBeNull();
  });

  it("refuses a personal address before saving, and never calls the API for it", async () => {
    const { api } = setup();
    await screen.findByText("sales@example.test");
    const card = applicationCard();
    fireEvent.change(within(card).getByLabelText("Work email address"), {
      target: { value: `someone@${PERSONAL_DOMAIN}` },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));
    expect(await within(card).findByText(/Use a work email address/)).toBeTruthy();
    expect(api.createNotificationRecipient).not.toHaveBeenCalled();
  });

  it("adds someone for one team and island", async () => {
    const { api } = setup();
    await screen.findByText("sales@example.test");
    const card = inquiryCard();
    fireEvent.change(within(card).getByLabelText("Work email address"), {
      target: { value: " desk@example.test " },
    });
    fireEvent.change(within(card).getByLabelText("Team"), { target: { value: "island_desk" } });
    fireEvent.change(within(card).getByLabelText("Island"), { target: { value: "2" } });
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));

    await within(card).findByText("desk@example.test");
    expect(api.createNotificationRecipient).toHaveBeenCalledWith({
      alert_kind: "new_inquiry",
      team: "island_desk",
      branch_id: 2,
      email: "desk@example.test",
    });
    expect(within(card).getByText("Step 1: Island Desk · Saipan")).toBeTruthy();
  });

  it("shows the server's words when it refuses an address", async () => {
    setup(response(), {
      createNotificationRecipient: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message: "Email already gets this email",
        }),
      ),
    });
    await screen.findByText("sales@example.test");
    const card = inquiryCard();
    fireEvent.change(within(card).getByLabelText("Work email address"), {
      target: { value: "sales@example.test" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));
    expect(await within(card).findByText("Email already gets this email")).toBeTruthy();
  });

  it("asks before removing, then removes", async () => {
    const { api } = setup();
    await screen.findByText("sales@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Remove sales@example.test" }));
    expect(await screen.findByText("Stop emailing sales@example.test?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.deleteNotificationRecipient).toHaveBeenCalledWith(1));
    await waitFor(() => expect(within(inquiryCard()).queryByText("sales@example.test")).toBeNull());
  });

  it("sends a test and says where it went on the test site", async () => {
    setup(response({ test_site: true }), {
      sendNotificationTest: vi.fn().mockResolvedValue({ sent: true, test_site: true }),
    });
    expect(await screen.findByTestId("test-site-note")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Send a test email to sales@example.test" }),
    );
    expect(
      await screen.findByText(/it went to the test inbox, not sales@example.test/),
    ).toBeTruthy();
  });

  it("lists emails that didn't go out and opens the inquiry it was about", async () => {
    const { onNavigate } = setup(
      response({
        problems: [
          {
            id: 5,
            alert_kind: "new_inquiry",
            subject_id: 42,
            reference: "INQ-20261210-XYZ789",
            branch_name: "Guam",
            problem_code: "no_recipient",
            problem: "Nobody is set up to get this email. Add someone below.",
            attempts: 1,
            created_at: "2026-12-10T01:00:00Z",
          },
        ],
      }),
    );
    const row = await screen.findByTestId("problem-row");
    expect(within(row).getByText("Inquiry INQ-20261210-XYZ789")).toBeTruthy();
    expect(within(row).getByText(/Nobody is set up/)).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Open it" }));
    expect(onNavigate).toHaveBeenCalledWith("inquiries");
    expect(new URLSearchParams(window.location.search).get("inquiry")).toBe("42");
  });
});
