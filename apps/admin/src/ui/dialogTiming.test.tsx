// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { Dialog } from "./Dialog";

// CI flake on RolesView ("closes it with Escape"): the dialog moved focus in a layout effect but
// listened for Escape in a passive effect, so an Escape pressed right after it appeared (before
// passive effects ran) was lost. A parent's layout effect runs after the dialog commits and
// before any passive effect, which makes that moment deterministic here.
function OpenThenEscapeAtOnce() {
  const [open, setOpen] = useState(true);
  useLayoutEffect(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }, []);
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Synthetic dialog">
      <p>Body</p>
    </Dialog>
  );
}

afterEach(() => cleanup());

describe("Dialog timing", () => {
  it("closes on an Escape pressed the moment it appears", async () => {
    render(<OpenThenEscapeAtOnce />);
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
