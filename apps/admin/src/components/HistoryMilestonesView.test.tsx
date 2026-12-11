// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HistoryMilestonesView } from "./HistoryMilestonesView";
import type { AdminApiClient } from "../lib/api";
import type { AdminHistoryMilestone } from "../types/admin";

// Slice W3: each stop says where it is on the map and which big number it shows; staff never
// type an era slug.

const T = "2026-12-11T00:00:00Z";

function stop(id: number, overrides: Partial<AdminHistoryMilestone> = {}): AdminHistoryMilestone {
  return {
    id,
    year_label: String(1940 + id * 10),
    era_slug: `synthetic-stop-${id}`,
    stop_location: "Synthetic Island Hub",
    title: `Synthetic stop ${id}`,
    body: "Synthetic body.",
    media_id: null,
    media: null,
    map_stop: null,
    big_number: null,
    big_number_caption: null,
    sort_order: id * 10,
    active: true,
    created_at: T,
    updated_at: T,
    ...overrides,
  };
}

function mockApi(milestones: AdminHistoryMilestone[]) {
  return {
    listHistoryMilestones: vi.fn().mockResolvedValue({ history_milestones: milestones }),
    updateHistoryMilestone: vi.fn(async (id: number, payload: Partial<AdminHistoryMilestone>) => ({
      history_milestone: { ...milestones.find((m) => m.id === id)!, ...payload },
    })),
    createHistoryMilestone: vi.fn(),
    getPhotoPicker: vi.fn().mockResolvedValue({ photos: [], other_photos: [] }),
  } as unknown as AdminApiClient;
}

afterEach(() => cleanup());

describe("HistoryMilestonesView map place and big number (W3)", () => {
  it("shows each stop's place on the map in plain words instead of its slug", async () => {
    render(
      <HistoryMilestonesView api={mockApi([stop(1, { map_stop: "east_hagatna" }), stop(2)])} />,
    );
    expect((await screen.findByTestId("milestone-map-1")).textContent).toBe(
      "On the map: Guam: East Hagåtña (the first home, 1949)",
    );
    expect(screen.getByTestId("milestone-map-2").textContent).toBe("On the map: Not on the map");
    expect(screen.queryByText("synthetic-stop-1")).toBeNull();
  });

  it("puts a stop on the map, sets its big number, and asks before leaving unsaved", async () => {
    const api = mockApi([stop(1), stop(2, { big_number: "500", big_number_caption: "cases" })]);
    render(<HistoryMilestonesView api={api} />);
    const row = await screen.findByTestId("milestone-row-1");
    fireEvent.click(within(row).getByRole("button", { name: "Edit Synthetic stop 1" }));
    const form = within(row).getByTestId("inline-edit-milestone-form");

    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);

    const place = within(form).getByLabelText("Where it is on the map") as HTMLSelectElement;
    expect(place.value).toBe("");
    fireEvent.change(place, { target: { value: "palau" } });
    fireEvent.change(within(form).getByLabelText(/Big number/), { target: { value: " 2027 " } });
    fireEvent.change(within(form).getByLabelText("Words under the big number"), {
      target: { value: "Synthetic new warehouse" },
    });
    expect(leave()).toBe(true);

    fireEvent.click(within(form).getByRole("button", { name: /Save Milestone/i }));
    await waitFor(() =>
      expect(api.updateHistoryMilestone).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          map_stop: "palau",
          big_number: "2027",
          big_number_caption: "Synthetic new warehouse",
        }),
      ),
    );
    const payload = (api.updateHistoryMilestone as ReturnType<typeof vi.fn>).mock.calls[0]![1];
    expect(payload).not.toHaveProperty("era_slug");
    await waitFor(() =>
      expect(screen.getByTestId("milestone-map-1").textContent).toBe(
        "On the map: Palau (Shimbros)",
      ),
    );
    expect(leave()).toBe(false);

    // Taking a stop off the map sends null; an empty big number goes back to the year and
    // clears its caption too.
    const rowTwo = screen.getByTestId("milestone-row-2");
    fireEvent.click(within(rowTwo).getByRole("button", { name: "Edit Synthetic stop 2" }));
    const formTwo = within(rowTwo).getByTestId("inline-edit-milestone-form");
    fireEvent.change(within(formTwo).getByLabelText(/Big number/), { target: { value: "" } });
    fireEvent.click(within(formTwo).getByRole("button", { name: /Save Milestone/i }));
    await waitFor(() =>
      expect(api.updateHistoryMilestone).toHaveBeenLastCalledWith(
        2,
        expect.objectContaining({ map_stop: null, big_number: null, big_number_caption: null }),
      ),
    );
  });

  it("keeps the words under the big number off until there's a big number", async () => {
    render(<HistoryMilestonesView api={mockApi([stop(1)])} />);
    const row = await screen.findByTestId("milestone-row-1");
    fireEvent.click(within(row).getByRole("button", { name: "Edit Synthetic stop 1" }));
    const form = within(row).getByTestId("inline-edit-milestone-form");
    const caption = within(form).getByLabelText(/Words under the big number/) as HTMLInputElement;
    expect(caption.disabled).toBe(true);
    expect(within(form).getByText(/Add a big number first/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/Big number/), { target: { value: "500" } });
    expect(caption.disabled).toBe(false);
  });

  it("asks before Edit on another stop, Add or Cancel drops unsaved changes", async () => {
    render(<HistoryMilestonesView api={mockApi([stop(1), stop(2)])} />);
    const rowOne = await screen.findByTestId("milestone-row-1");
    fireEvent.click(within(rowOne).getByRole("button", { name: "Edit Synthetic stop 1" }));
    const form = within(rowOne).getByTestId("inline-edit-milestone-form");
    fireEvent.change(within(form).getByLabelText("Place"), { target: { value: "Unsaved place" } });

    const dialog = () => screen.queryByRole("alertdialog", { name: "Leave without saving?" });
    // Edit on another stop: Keep editing leaves the form as it was.
    fireEvent.click(
      within(screen.getByTestId("milestone-row-2")).getByRole("button", {
        name: "Edit Synthetic stop 2",
      }),
    );
    expect(dialog()).toBeTruthy();
    fireEvent.click(within(dialog()!).getByRole("button", { name: "Keep editing" }));
    expect((within(form).getByLabelText("Place") as HTMLInputElement).value).toBe("Unsaved place");

    // Add and Cancel ask too; leaving opens what was asked for.
    fireEvent.click(screen.getByRole("button", { name: /Add Milestone/ }));
    expect(dialog()).toBeTruthy();
    fireEvent.click(within(dialog()!).getByRole("button", { name: "Keep editing" }));
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(dialog()!).getByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(screen.queryByTestId("inline-edit-milestone-form")).toBeNull());

    // A form with no changes closes without asking.
    fireEvent.click(within(rowOne).getByRole("button", { name: "Edit Synthetic stop 1" }));
    fireEvent.click(
      within(screen.getByTestId("inline-edit-milestone-form")).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(dialog()).toBeNull();
    expect(screen.queryByTestId("inline-edit-milestone-form")).toBeNull();
  });
});
