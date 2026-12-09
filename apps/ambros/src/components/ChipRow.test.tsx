// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
});
