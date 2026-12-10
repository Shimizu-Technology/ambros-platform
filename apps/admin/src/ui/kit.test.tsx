// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Button, ConfirmDialog, Dialog, SegmentedControl, type SegmentOption } from ".";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LEVELS: SegmentOption<"none" | "view" | "manage">[] = [
  { value: "none", label: "None" },
  { value: "view", label: "View" },
  { value: "manage", label: "Edit" },
];

function Levels({ options = LEVELS }: { options?: typeof LEVELS }) {
  const [value, setValue] = useState<"none" | "view" | "manage">("none");
  return <SegmentedControl label="Brands" options={options} value={value} onChange={setValue} />;
}

describe("SegmentedControl", () => {
  it("is a radiogroup with one tab stop that arrow keys move, skipping disabled options", () => {
    render(
      <Levels
        options={[
          LEVELS[0]!,
          { ...LEVELS[1]!, disabled: true, disabledReason: "Not offered here." },
          LEVELS[2]!,
        ]}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: "Brands" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);
    radios[0]!.focus();
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Edit" }).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Edit" }));
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "None" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("segment-reasons").textContent).toBe("View: Not offered here.");
  });

  it("becomes a select instead of clipping when the labels don't fit", () => {
    // jsdom has no layout: pretend the parent is 120px wide and the labels need 240px.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 240,
    } as DOMRect);
    render(<Levels />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    const select = screen.getByRole("combobox", { name: "Brands" }) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["None", "View", "Edit"]);
    fireEvent.change(select, { target: { value: "manage" } });
    expect(select.value).toBe("manage");
  });

  it("says “Choose…” in its select form while nothing is chosen, never the first option", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 240,
    } as DOMRect);
    function Unanswered() {
      const [value, setValue] = useState<"" | "yes" | "no">("");
      return (
        <SegmentedControl
          label="Shows alcohol?"
          options={[
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
          value={value}
          onChange={setValue}
        />
      );
    }
    render(<Unanswered />);
    const select = screen.getByRole("combobox", { name: "Shows alcohol?" }) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(select.selectedOptions[0]!.textContent).toBe("Choose…");
    expect(select.options[0]!.disabled).toBe(true);
    fireEvent.change(select, { target: { value: "no" } });
    expect(select.value).toBe("no");
    // Once answered, the placeholder goes away.
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Yes", "No"]);
  });

  it("steps from the first usable option when the selected one is disabled", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Where"
        value="a"
        onChange={onChange}
        options={[
          { value: "a", label: "A", disabled: true },
          { value: "b", label: "B" },
          { value: "c", label: "C" },
          { value: "d", label: "D" },
        ]}
      />,
    );
    fireEvent.keyDown(screen.getByRole("radiogroup", { name: "Where" }), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("d");
  });

  it("measures again when a label changes but the count stays the same", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return { width: (this.textContent ?? "").length * 10 } as DOMRect;
    });
    const short = [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ];
    const long = [
      { value: "a", label: "A much longer label" },
      { value: "b", label: "B" },
    ];
    const { rerender } = render(
      <SegmentedControl label="Size" options={short} value="a" onChange={() => {}} />,
    );
    expect(screen.getByRole("radiogroup", { name: "Size" })).toBeTruthy();
    rerender(<SegmentedControl label="Size" options={long} value="a" onChange={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Size" })).toBeTruthy();
  });

  it("keeps the segments when they fit", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 240,
    } as DOMRect);
    render(<Levels />);
    expect(screen.getByRole("radiogroup", { name: "Brands" })).toBeTruthy();
  });
});

describe("Button", () => {
  it("never wraps or shrinks, and shows a disabled reason as visible text", () => {
    render(
      <Button disabled disabledReason="Create a role first.">
        New role
      </Button>,
    );
    const button = screen.getByRole("button", { name: "New role" });
    expect(button.className).toMatch(/whitespace-nowrap/);
    expect(button.className).toMatch(/shrink-0/);
    expect(button.className).toMatch(/min-h-11/);
    expect(button.getAttribute("aria-describedby")).toBe(
      screen.getByText("Create a role first.").id,
    );
  });
});

describe("Dialog", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    const [confirm, setConfirm] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Person">
          <button type="button" onClick={() => setConfirm(true)}>
            Remove
          </button>
        </Dialog>
        <ConfirmDialog
          open={confirm}
          title="Remove them?"
          confirmLabel="Remove"
          onConfirm={() => setConfirm(false)}
          onCancel={() => setConfirm(false)}
        />
      </>
    );
  }

  it("traps Tab, closes the top dialog only on Escape and returns focus each time", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Person" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    const remove = within(dialog).getByRole("button", { name: "Remove" });
    expect(document.activeElement).toBe(close);

    remove.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(remove);

    fireEvent.click(remove);
    expect(screen.getByRole("alertdialog", { name: "Remove them?" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Person" })).toBeTruthy();
    expect(document.activeElement).toBe(remove);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps the page locked until the last of two stacked dialogs closes, in any order", () => {
    function Two({ a, b }: { a: boolean; b: boolean }) {
      return (
        <>
          <Dialog open={a} onClose={() => {}} title="First" />
          <Dialog open={b} onClose={() => {}} title="Second" />
        </>
      );
    }
    document.body.style.overflow = "";
    const { rerender } = render(<Two a={false} b={false} />);
    rerender(<Two a={true} b={false} />);
    rerender(<Two a={true} b={true} />);
    rerender(<Two a={false} b={true} />);
    expect(document.body.style.overflow).toBe("hidden");
    rerender(<Two a={false} b={false} />);
    expect(document.body.style.overflow).toBe("");
  });
});
