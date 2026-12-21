// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VisitDay, VisitDaysState } from "../lib/visitDays";
import { VisitWindowOptions } from "./VisitPicker";

// Slice R4: the time step while the days are read again, after a failed read, and on a day with
// nothing left. Synthetic days only.

afterEach(cleanup);

const DAY: VisitDay = {
  iso: "2027-01-06",
  dow: "Wed",
  label: "Jan 6",
  long: "Wednesday, Jan 6",
  windows: [
    { id: "am", label: "10 AM – 12 PM", open: false, reason: "full" },
    { id: "pm", label: "4 – 6 PM", open: true, reason: null },
  ],
};

function state(status: VisitDaysState["status"], days: VisitDay[] = []): VisitDaysState {
  return { status, days, reload: vi.fn() };
}

describe("VisitWindowOptions", () => {
  it("says it's finding times while the days load", () => {
    render(
      <VisitWindowOptions visits={state("loading")} day={null} selected={null} onPick={vi.fn()} />,
    );
    expect(screen.getByTestId("visit-windows-loading").textContent).toBe("Finding open times…");
  });

  it("offers Try again when the times fail to load", () => {
    const visits = state("error");
    render(<VisitWindowOptions visits={visits} day={null} selected={null} onPick={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(visits.reload).toHaveBeenCalledTimes(1);
  });

  it("says to go back when the day has no open time left", () => {
    const shut: VisitDay = { ...DAY, windows: DAY.windows.map((w) => ({ ...w, open: false })) };
    render(
      <VisitWindowOptions
        visits={state("ready", [shut])}
        day={shut}
        selected={null}
        onPick={vi.fn()}
      />,
    );
    expect(screen.getByTestId("visit-windows-none").textContent).toContain("pick another day");
    render(
      <VisitWindowOptions visits={state("ready")} day={null} selected={null} onPick={vi.fn()} />,
    );
    expect(screen.getAllByTestId("visit-windows-none")).toHaveLength(2);
  });

  it("lists the day's times, a full one disabled with why", () => {
    const onPick = vi.fn();
    render(
      <VisitWindowOptions
        visits={state("ready", [DAY])}
        day={DAY}
        selected={null}
        onPick={onPick}
      />,
    );
    const full = screen.getByRole("button", { name: /10 AM/ }) as HTMLButtonElement;
    expect(full.disabled).toBe(true);
    expect(full.textContent).toContain("Full");
    fireEvent.click(screen.getByRole("button", { name: /4 – 6 PM/ }));
    expect(onPick).toHaveBeenCalledWith("pm");
  });
});
