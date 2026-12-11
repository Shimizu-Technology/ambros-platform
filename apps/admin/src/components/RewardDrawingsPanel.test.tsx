// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminDrawing, AdminDrawingWinner, AdminDrawingsResponse } from "../types/admin";
import { RewardDrawingsPanel } from "./RewardDrawingsPanel";
import { scrollLockCount, unlockScroll } from "../ui";

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

const due: AdminDrawing = {
  id: 7,
  title: "Synthetic Cooler",
  active: true,
  draw_at: "2026-12-10T08:00:00Z",
  draw_due: true,
  called_off_at: null,
  entries_total: 148,
  members_count: 37,
  eligible_members_count: 36,
  refunded_entries_count: 0,
  entries_left_to_refund: 0,
  points_cost: 20,
  drawn: false,
  winners: [],
};

const winner: AdminDrawingWinner = {
  id: 91,
  position: 1,
  status: "won",
  member_reference: "CGR-•••••3XQ",
  member_status: "active",
  member_entries: 3,
  pool_total: 148,
  drawn_at: "2026-12-10T09:00:00Z",
  drawn_by: "Sam Example",
  claim_by: "2026-12-24T09:00:00Z",
  claim_open: true,
  prize_pickup: null,
  email: "none",
  redrawn_at: null,
  redrawn_by: null,
  redraw_reason: null,
  redraw_note: null,
  replaces_winner_id: null,
};

function api(response: AdminDrawingsResponse, overrides: Partial<AdminApiClient> = {}) {
  return {
    listDrawings: vi.fn().mockResolvedValue(response),
    drawWinners: vi.fn(),
    redrawWinner: vi.fn(),
    callOffDrawing: vi.fn(),
    ...overrides,
  } as unknown as AdminApiClient;
}

const listed = (drawings: AdminDrawing[], canManage = true): AdminDrawingsResponse => ({
  drawings,
  can_manage: canManage,
  claim_days: 14,
  max_winners: 20,
  next_page: null,
});

describe("RewardDrawingsPanel", () => {
  it("shows entries in plain words, and draws only after a confirm step, with one key per try", async () => {
    const drawn: AdminDrawing = {
      ...due,
      drawn: true,
      winners: [winner, { ...winner, id: 92, position: 2 }],
    };
    const client = api(listed([due]), {
      drawWinners: vi.fn().mockResolvedValue({ drawing: drawn, replayed: false }),
    });
    render(<RewardDrawingsPanel api={client} />);

    const row = await screen.findByTestId("drawing-row");
    expect(row.textContent).toContain("148 entries from 37 members");
    expect(row.textContent).toContain("1 member is paused or closed and can't win.");
    expect(row.textContent).toContain("Ready to draw");

    fireEvent.click(within(row).getByRole("button", { name: "Draw winners" }));
    const dialog = await screen.findByTestId("draw-dialog");
    expect(client.drawWinners).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("How many winners?"), {
      target: { value: "2" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Draw 2 winners" }));

    await waitFor(() => expect(client.drawWinners).toHaveBeenCalledTimes(1));
    const [id, count, key] = vi.mocked(client.drawWinners).mock.calls[0]!;
    expect([id, count]).toEqual([7, 2]);
    expect(key).toMatch(/^draw-[A-Za-z0-9_-]{8,}/);
    expect((await screen.findByTestId("drawings-notice")).textContent).toContain(
      "Drew 2 winners for Synthetic Cooler.",
    );
    expect(screen.getAllByTestId("winner-row")).toHaveLength(2);
    expect(screen.getAllByTestId("winner-row")[0]?.textContent).toContain("Prize 1 · CGR-•••••3XQ");
    expect(screen.getAllByTestId("winner-row")[0]?.textContent).toContain("3 entries of 148");
  });

  it("shows a refused draw in the dialog", async () => {
    const client = api(listed([due]), {
      drawWinners: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "x",
          code: "not_enough_entries",
          message: "Only 1 member can win this drawing.",
        }),
      ),
    });
    render(<RewardDrawingsPanel api={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Draw winners" }));
    const dialog = await screen.findByTestId("draw-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Draw 1 winner" }));
    expect(await within(dialog).findByText("Only 1 member can win this drawing.")).toBeTruthy();
  });

  it("calls a drawing off only after confirming, and says what came back", async () => {
    const off: AdminDrawing = {
      ...due,
      called_off_at: "2026-12-11T00:00:00Z",
      refunded_entries_count: 148,
      active: false,
    };
    const client = api(listed([due]), {
      callOffDrawing: vi.fn().mockResolvedValue({
        drawing: off,
        refunded_entries: 40,
        refunded_points: 2960,
        remaining_entries: 0,
        finishing_in_background: false,
      }),
    });
    render(<RewardDrawingsPanel api={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Call off and refund" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm.textContent).toContain(
      "Every entry is cancelled and its points go back to the member",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "Call off and refund" }));
    await waitFor(() => expect(client.callOffDrawing).toHaveBeenCalledWith(7));
    expect((await screen.findByTestId("drawings-notice")).textContent).toContain(
      "Synthetic Cooler is called off. 40 entries refunded (2,960 points).",
    );
    expect(screen.queryByRole("button", { name: "Call off and refund" })).toBeNull();
  });

  it('redraws with a reason, and keeps "didn\'t claim" off while they still have time', async () => {
    const drawn: AdminDrawing = { ...due, drawn: true, winners: [winner] };
    const client = api(listed([drawn]), {
      redrawWinner: vi.fn().mockResolvedValue({
        drawing: {
          ...drawn,
          winners: [
            { ...winner, id: 93 },
            {
              ...winner,
              status: "redrawn",
              redraw_reason: "not_eligible",
              redraw_note: "Lives off island",
            },
          ],
        },
      }),
    });
    render(<RewardDrawingsPanel api={client} />);
    expect((await screen.findByTestId("winner-row")).textContent).toContain(
      "Hasn't booked a pickup yet. They have until Dec 24.",
    );
    expect(screen.getByTestId("winner-row").textContent).toContain("No email on their account.");
    fireEvent.click(screen.getByRole("button", { name: "Draw someone else" }));
    const dialog = await screen.findByTestId("redraw-dialog");
    expect(
      (within(dialog).getByRole("radio", { name: /didn't claim/ }) as HTMLInputElement).disabled,
    ).toBe(true);
    const confirm = within(dialog).getByRole("button", { name: "Draw someone else" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("radio", { name: /can't win/ }));
    // A reason in their own words first.
    fireEvent.click(confirm);
    expect(within(dialog).getByRole("alert").textContent).toContain("why they can't win");
    expect(client.redrawWinner).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Why can't they win?"), {
      target: { value: "Lives off island" },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(client.redrawWinner).toHaveBeenCalledWith(91, "not_eligible", "Lives off island"),
    );
    expect(await screen.findByText(/this member couldn't win \(Lives off island\)/)).toBeTruthy();
  });

  it("offers Finish refunding for a call-off that stopped part way", async () => {
    const stuck: AdminDrawing = {
      ...due,
      called_off_at: "2026-12-11T00:00:00Z",
      refunded_entries_count: 100,
      entries_left_to_refund: 48,
    };
    const client = api(listed([stuck]), {
      callOffDrawing: vi.fn().mockResolvedValue({
        drawing: { ...stuck, refunded_entries_count: 148, entries_left_to_refund: 0 },
        refunded_entries: 48,
        refunded_points: 960,
        remaining_entries: 0,
        finishing_in_background: false,
      }),
    });
    render(<RewardDrawingsPanel api={client} />);
    const row = await screen.findByTestId("drawing-row");
    expect(row.textContent).toContain("48 entries still to refund.");
    fireEvent.click(within(row).getByRole("button", { name: "Finish refunding" }));
    await waitFor(() => expect(client.callOffDrawing).toHaveBeenCalledWith(7));
    expect((await screen.findByTestId("drawings-notice")).textContent).toContain(
      "48 entries refunded",
    );
    expect(screen.queryByRole("button", { name: "Finish refunding" })).toBeNull();
  });

  it("reads the list again once a draw date passes, without reopening the tab", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const soon: AdminDrawing = {
        ...due,
        draw_due: false,
        draw_at: new Date(Date.now() + 60_000).toISOString(),
      };
      const listDrawings = vi
        .fn()
        .mockResolvedValueOnce(listed([soon]))
        .mockResolvedValue(listed([{ ...soon, draw_due: true }]));
      render(<RewardDrawingsPanel api={api(listed([]), { listDrawings })} />);
      await screen.findByText(/You can draw winners from/);
      expect(screen.queryByRole("button", { name: "Draw winners" })).toBeNull();
      await vi.advanceTimersByTimeAsync(62_000);
      expect(await screen.findByRole("button", { name: "Draw winners" })).toBeTruthy();
      expect(listDrawings).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads older drawings on request", async () => {
    const older: AdminDrawing = { ...due, id: 8, title: "Synthetic Older Drawing" };
    const listDrawings = vi
      .fn()
      .mockImplementation(async (page?: number) =>
        page === 2 ? listed([older]) : { ...listed([due]), next_page: 2 },
      );
    render(<RewardDrawingsPanel api={api(listed([]), { listDrawings })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show older drawings" }));
    expect(await screen.findByText("Synthetic Older Drawing")).toBeTruthy();
    expect(screen.getAllByTestId("drawing-row")).toHaveLength(2);
    expect(listDrawings).toHaveBeenLastCalledWith(2);
  });

  it("shows view-only staff the drawings with no actions", async () => {
    render(
      <RewardDrawingsPanel
        api={api(listed([{ ...due, drawn: true, winners: [winner] }], false))}
      />,
    );
    await screen.findByTestId("winner-row");
    expect(screen.queryByRole("button", { name: /Draw|Call off/ })).toBeNull();
  });
});
