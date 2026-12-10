// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminEventCandidate, AdminEventCandidatesResponse } from "../types/admin";
import { ThisWeekView } from "./ThisWeekView";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const candidate: AdminEventCandidate = {
  id: 11,
  source: "hafapass",
  external_id: "501",
  status: "candidate",
  title: "Synthetic Oak & Smoke Night",
  slug: "oak-smoke-night",
  starts_at: "2026-12-11T08:00:00Z",
  ends_at: "2026-12-11T11:00:00Z",
  venue: "Synthetic Hall, Tumon",
  summary: "Synthetic pairing night.",
  category_label: "Nightlife",
  organizer_name: "Synthetic Promoter",
  price_from_cents: 1500,
  age_restriction: "twenty_one_plus",
  adults_only: true,
  hafapass_url: "https://hafapass.example.test/events/oak-smoke-night?utm_source=current-guam",
  synced_at: "2026-12-10T00:00:00Z",
  decided_at: null,
  curated_event: null,
};

function queue(
  overrides: Partial<AdminEventCandidatesResponse> = {},
): AdminEventCandidatesResponse {
  return {
    event_candidates: [candidate],
    counts: { candidate: 1 },
    feed: {
      configured: true,
      web_base_url: "https://hafapass.example.test",
      last_synced_at: "2026-12-10T00:00:00Z",
    },
    can_manage: true,
    ...overrides,
  };
}

function makeApi(overrides: Partial<AdminApiClient> = {}) {
  return {
    listEventCandidates: vi.fn().mockResolvedValue(queue()),
    promoteEventCandidate: vi.fn().mockResolvedValue({
      event_candidate: { ...candidate, status: "promoted" },
      curated_event: { id: 90, slug: "hafapass-oak-smoke-night" },
    }),
    ignoreEventCandidate: vi.fn().mockResolvedValue({
      event_candidate: { ...candidate, status: "ignored" },
    }),
    listOutboundClicks: vi.fn().mockResolvedValue({
      outbound_clicks: [
        {
          curated_event_id: 90,
          title: "Michelob Ultra Guam Golf Invitational",
          slug: "sample-hafagolf-invitational",
          source_kind: "hafagolf",
          starts_at: "2026-12-12T21:00:00Z",
          active: true,
          is_sample: true,
          destination_url: "https://golf.shimizu-technology.com",
          clicks_total: 12,
          clicks_last_7_days: 5,
          last_clicked_at: "2026-12-10T01:00:00Z",
        },
      ],
    }),
    ...overrides,
  } as unknown as AdminApiClient;
}

describe("ThisWeekView", () => {
  it("promotes a candidate with a pasted /go/ link, keeping HåfaPass's 21+ marking", async () => {
    const api = makeApi();
    render(<ThisWeekView api={api} canManage />);
    const card = await screen.findByTestId("candidate-11");
    expect(card.textContent).toContain(
      "Synthetic Hall, Tumon · Nightlife · Synthetic Promoter · From $15",
    );

    const adult = within(card).getByRole("checkbox", { name: /21\+ event/ }) as HTMLInputElement;
    expect(adult.checked).toBe(true);
    expect(adult.disabled).toBe(true);

    fireEvent.change(within(card).getByLabelText(/HåfaPass \/go\/ link/), {
      target: { value: "https://hafapass.example.test/go/AB12CD34EF" },
    });
    fireEvent.click(within(card).getByRole("checkbox", { name: "Has a giveaway" }));
    fireEvent.click(within(card).getByRole("button", { name: "Promote to Current Guam" }));

    await waitFor(() =>
      expect(api.promoteEventCandidate).toHaveBeenCalledWith(11, {
        partner_link_url: "https://hafapass.example.test/go/AB12CD34EF",
        age_gate_21: true,
        giveaway: true,
      }),
    );
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "“Synthetic Oak & Smoke Night” is now live on Current Guam’s This Week tab.",
    );
  });

  it("shows the API's message when a pasted link is refused", async () => {
    const api = makeApi({
      promoteEventCandidate: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "invalid_partner_link",
          message: "Paste a HåfaPass link that looks like https://hafapass.example.test/go/CODE.",
        }),
      ),
    });
    render(<ThisWeekView api={api} canManage />);
    const card = await screen.findByTestId("candidate-11");
    fireEvent.click(within(card).getByRole("button", { name: "Promote to Current Guam" }));
    expect((await within(card).findByRole("alert")).textContent).toContain("/go/CODE");
  });

  it("ignores a candidate", async () => {
    const api = makeApi();
    render(<ThisWeekView api={api} canManage />);
    const card = await screen.findByTestId("candidate-11");
    fireEvent.click(within(card).getByRole("button", { name: "Ignore" }));
    await waitFor(() => expect(api.ignoreEventCandidate).toHaveBeenCalledWith(11));
  });

  it("shows view-only staff the queue and counts with no write controls", async () => {
    render(<ThisWeekView api={makeApi()} canManage={false} />);
    const card = await screen.findByTestId("candidate-11");
    expect(within(card).queryByRole("button", { name: "Promote to Current Guam" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Ignore" })).toBeNull();
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(within(card).queryByRole("checkbox")).toBeNull();
    const row = await screen.findByTestId("clicks-90");
    expect(row.textContent).toContain("Michelob Ultra Guam Golf Invitational");
    expect(row.textContent).toContain("HafaGolf");
    expect(row.textContent).toContain("5");
    expect(row.textContent).toContain("12");
  });

  it("hides write controls when the API says the person can't manage", async () => {
    render(
      <ThisWeekView
        api={makeApi({
          listEventCandidates: vi.fn().mockResolvedValue(queue({ can_manage: false })),
        })}
        canManage
      />,
    );
    const card = await screen.findByTestId("candidate-11");
    expect(within(card).queryByRole("button", { name: "Promote to Current Guam" })).toBeNull();
  });

  it("keeps the queue filter in the URL and says when the feed isn't connected", async () => {
    const api = makeApi({
      listEventCandidates: vi.fn().mockResolvedValue(
        queue({
          event_candidates: [],
          counts: {},
          feed: { configured: false, web_base_url: null, last_synced_at: null },
        }),
      ),
    });
    render(<ThisWeekView api={api} canManage />);
    expect((await screen.findByTestId("feed-status")).textContent).toContain("isn’t connected");
    expect(screen.getByTestId("queue-empty").textContent).toContain("Nothing waiting");

    fireEvent.click(screen.getByRole("tab", { name: "Ignored" }));
    await waitFor(() => expect(api.listEventCandidates).toHaveBeenLastCalledWith("ignored"));
    expect(window.location.search).toBe("?queue=ignored");
  });

  it("keeps the queue on screen when click counts fail, with the error in the counts section", async () => {
    const api = makeApi({
      listOutboundClicks: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 500,
          error: "server_error",
          code: "server_error",
          message: "Link taps are unavailable right now.",
        }),
      ),
    });
    render(<ThisWeekView api={api} canManage />);
    expect(await screen.findByTestId("candidate-11")).toBeTruthy();
    expect((await screen.findByTestId("clicks-error")).textContent).toContain(
      "Link taps are unavailable right now.",
    );
    expect(screen.queryByText("Unable to load the HåfaPass queue.")).toBeNull();
  });

  it("after a decision settles, reloads the filter showing now, not the one it started under", async () => {
    type Promoted = Awaited<ReturnType<AdminApiClient["promoteEventCandidate"]>>;
    let finishPromote: (value: Promoted) => void = () => {};
    const ignoredCandidate = {
      ...candidate,
      id: 12,
      status: "ignored" as const,
      title: "Old ignored",
    };
    const listEventCandidates = vi.fn(async (status?: string) =>
      status === "ignored"
        ? queue({ event_candidates: [ignoredCandidate], counts: { ignored: 1 } })
        : queue(),
    );
    const api = makeApi({
      listEventCandidates,
      promoteEventCandidate: vi.fn(
        () =>
          new Promise<Promoted>((resolve) => {
            finishPromote = resolve;
          }),
      ),
    });
    render(<ThisWeekView api={api} canManage />);
    const card = await screen.findByTestId("candidate-11");
    fireEvent.click(within(card).getByRole("button", { name: "Promote to Current Guam" }));

    fireEvent.click(screen.getByRole("tab", { name: "Ignored" }));
    expect(await screen.findByTestId("candidate-12")).toBeTruthy();
    listEventCandidates.mockClear();

    await act(async () => {
      finishPromote({ event_candidate: candidate, curated_event: { id: 90, slug: "x" } });
    });
    await waitFor(() => expect(listEventCandidates).toHaveBeenCalled());
    expect(listEventCandidates.mock.calls.map((c) => c[0])).toEqual(["ignored"]);
    expect(screen.getByTestId("candidate-12")).toBeTruthy();
    expect(screen.queryByTestId("candidate-11")).toBeNull();
  });
});
