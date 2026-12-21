// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChipRow } from "./ChipRow";

afterEach(cleanup);

describe("ChipRow", () => {
  it("is one labelled, non-wrapping scroll row", () => {
    render(
      <ChipRow label="Filter by island" testId="row">
        <button type="button">Guam</button>
        <button type="button">Saipan</button>
      </ChipRow>,
    );
    const row = screen.getByTestId("row");
    expect(row.getAttribute("role")).toBe("group");
    expect(row.getAttribute("aria-label")).toBe("Filter by island");
    expect(row.getAttribute("data-scroll-row")).toBe("true");
    expect(row.className).toContain("chip-row");
    expect(row.className).toContain("flex-nowrap");
    expect(row.style.getPropertyValue("--chip-row-inset")).toBe("var(--gutter)");
  });

  it("reveals an active item that arrives after mount, preferring the changed selection", async () => {
    const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetLeft");
    Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.chipActive === "true"
          ? 600
          : this.getAttribute("aria-pressed") === "true"
            ? 10
            : 0;
      },
    });
    try {
      const { rerender } = render(
        <ChipRow testId="row" activeKey="same">
          <button type="button">All</button>
        </ChipRow>,
      );
      const row = screen.getByTestId("row");
      Object.defineProperty(row, "clientWidth", { configurable: true, value: 300 });
      expect(row.scrollLeft).toBe(0);
      rerender(
        <ChipRow testId="row" activeKey="same">
          <button type="button" aria-pressed="true">
            New arrivals
          </button>
          <button type="button" aria-pressed="true" data-chip-active="true">
            American Samoa
          </button>
        </ChipRow>,
      );
      await waitFor(() => expect(row.scrollLeft).toBeGreaterThan(300));
    } finally {
      if (offset) Object.defineProperty(HTMLElement.prototype, "offsetLeft", offset);
    }
  });

  it("renders as a list with a card inset, and scrolls the active item into the row", () => {
    const { rerender } = render(
      <ChipRow as="ul" inset="24px" testId="row" activeKey="a">
        <li>
          <a href="/a">A</a>
        </li>
        <li>
          <a href="/b" aria-current="page">
            B
          </a>
        </li>
      </ChipRow>,
    );
    const row = screen.getByTestId("row");
    expect(row.tagName).toBe("UL");
    expect(row.getAttribute("role")).toBeNull();
    expect(row.style.getPropertyValue("--chip-row-inset")).toBe("24px");

    const active = row.querySelector<HTMLElement>('[aria-current="page"]')!;
    Object.defineProperty(active, "offsetLeft", { configurable: true, value: 400 });
    Object.defineProperty(active, "offsetWidth", { configurable: true, value: 80 });
    Object.defineProperty(row, "clientWidth", { configurable: true, value: 300 });
    rerender(
      <ChipRow as="ul" inset="24px" testId="row" activeKey="b">
        <li>
          <a href="/a">A</a>
        </li>
        <li>
          <a href="/b" aria-current="page">
            B
          </a>
        </li>
      </ChipRow>,
    );
    expect(row.scrollLeft).toBeGreaterThan(0);
  });

  it("adds desktop scroll buttons on each edge with more to scroll, and drops each at its end", async () => {
    render(
      <ChipRow label="Filter by island" testId="row">
        <button type="button">Guam</button>
        <button type="button">Majuro &amp; Ebeye (Marshall Islands)</button>
      </ChipRow>,
    );
    const row = screen.getByTestId("row");
    expect(screen.queryByTestId("row-scroll-end")).toBeNull();
    Object.defineProperty(row, "scrollWidth", { configurable: true, value: 900 });
    Object.defineProperty(row, "clientWidth", { configurable: true, value: 300 });
    const calls: ScrollToOptions[] = [];
    row.scrollBy = ((options: ScrollToOptions) => calls.push(options)) as typeof row.scrollBy;

    act(() => {
      row.dispatchEvent(new Event("scroll"));
    });
    const end = await screen.findByRole("button", { name: "Filter by island: scroll right" });
    expect(end.getAttribute("aria-controls")).toBe(row.id);
    expect(screen.queryByRole("button", { name: "Filter by island: scroll left" })).toBeNull();
    fireEvent.click(end);
    expect(calls[0]?.left).toBe(240);

    // Scrolled to the end: the end button goes, the start button shows, and focus moves to it.
    end.focus();
    row.scrollLeft = 600;
    act(() => {
      row.dispatchEvent(new Event("scroll"));
    });
    const start = await screen.findByRole("button", { name: "Filter by island: scroll left" });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Filter by island: scroll right" })).toBeNull(),
    );
    expect(document.activeElement).toBe(start);
    fireEvent.click(start);
    expect(calls[1]?.left).toBe(-240);
  });

  it("hands focus over in the same commit that removes the focused scroll button", async () => {
    render(
      <ChipRow label="Filter by island" testId="row">
        <button type="button">Guam</button>
        <button type="button">Majuro &amp; Ebeye (Marshall Islands)</button>
      </ChipRow>,
    );
    const row = screen.getByTestId("row");
    Object.defineProperty(row, "scrollWidth", { configurable: true, value: 900 });
    Object.defineProperty(row, "clientWidth", { configurable: true, value: 300 });
    act(() => {
      row.dispatchEvent(new Event("scroll"));
    });
    const end = await screen.findByRole("button", { name: "Filter by island: scroll right" });
    end.focus();

    // Outside act(), React commits the scroll's update on its own schedule and runs passive effects
    // in a later task. The observer runs right after the commit that takes the button out.
    const frame = row.parentElement!;
    const focusWhenRemoved = new Promise<Element | null>((resolve) => {
      const observer = new MutationObserver(() => {
        if (frame.contains(end)) return;
        observer.disconnect();
        resolve(document.activeElement);
      });
      observer.observe(frame, { childList: true });
    });
    const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      row.scrollLeft = 600;
      row.dispatchEvent(new Event("scroll"));
      const focused = await focusWhenRemoved;
      expect(focused).toBe(screen.getByRole("button", { name: "Filter by island: scroll left" }));
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  });
});
