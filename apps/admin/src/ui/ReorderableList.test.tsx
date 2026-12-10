// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminApiError } from "../lib/api";
import { ReorderableList } from ".";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Person {
  id: number;
  name: string;
}

const PEOPLE: Person[] = [
  { id: 1, name: "Synthetic Ana" },
  { id: 2, name: "Synthetic Ben" },
  { id: 3, name: "Synthetic Cy" },
];

/** A parent that saves like the admin screens do: one call, then adopts the saved order. */
function Harness({
  save,
  onListChanged,
  canReorder = true,
}: {
  save: (ids: number[], previous: number[]) => Promise<void> | void;
  onListChanged?: () => void;
  canReorder?: boolean;
}) {
  const [items, setItems] = useState(PEOPLE);
  return (
    <ReorderableList
      items={items}
      getId={(p) => p.id}
      getLabel={(p) => p.name}
      label="People order"
      canReorder={canReorder}
      onListChanged={onListChanged}
      onReorder={async (ids, previous) => {
        await save(ids, previous);
        setItems(ids.map((id) => PEOPLE.find((p) => p.id === id)!));
      }}
      itemTestId={(p) => `row-${p.id}`}
      renderItem={(p) => <span>{p.name}</span>}
    />
  );
}

const order = () => screen.getAllByTestId(/^row-/).map((row) => row.dataset.testid);

describe("ReorderableList", () => {
  it("saves each move with one call carrying the new order and the order it replaced", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(<Harness save={save} />);

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    await waitFor(() => expect(order()).toEqual(["row-1", "row-3", "row-2"]));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith([1, 3, 2], [1, 2, 3]);
  });

  it("announces the new place and keeps focus on the pressed arrow for the next press", async () => {
    render(<Harness save={vi.fn().mockResolvedValue(undefined)} />);
    const up = screen.getByRole("button", { name: "Move Synthetic Cy up" });
    up.focus();
    fireEvent.click(up);
    await waitFor(() =>
      expect(screen.getByTestId("reorder-announcement").textContent).toBe(
        "Synthetic Cy is now 2nd of 3.",
      ),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Synthetic Cy up" }),
    );

    // At the top the up arrow is disabled, so focus moves to the down arrow instead of the page.
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    await waitFor(() => expect(order()).toEqual(["row-3", "row-1", "row-2"]));
    expect(screen.getByTestId("reorder-announcement").textContent).toBe(
      "Synthetic Cy is now 1st of 3.",
    );
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Synthetic Cy down" }),
    );
  });

  it("offers Undo for the last move, which puts the old order back with one call", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(<Harness save={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Ana down" }));
    await waitFor(() => expect(screen.getByTestId("toast").textContent).toContain("Order saved."));

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(order()).toEqual(["row-1", "row-2", "row-3"]));
    expect(save).toHaveBeenLastCalledWith([1, 2, 3], [2, 1, 3]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("reorder-announcement").textContent).toBe("Order restored.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("on list_changed shows the plain message, puts the old order back and reloads the list", async () => {
    const save = vi.fn().mockRejectedValue(
      new AdminApiError({
        status: 409,
        error: "conflict",
        code: "list_changed",
        message: "server wording",
      }),
    );
    const reload = vi.fn();
    render(<Harness save={save} onListChanged={reload} />);

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
    );
    expect(reload).toHaveBeenCalledTimes(1);
    expect(order()).toEqual(["row-1", "row-2", "row-3"]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("ignores more moves while one is saving, so each move is one request", async () => {
    let finish: () => void = () => {};
    const save = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<Harness save={save} />);

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    // The row moves at once while the request is in flight.
    expect(order()).toEqual(["row-1", "row-3", "row-2"]);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Ana down" }));
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    expect(order()).toEqual(["row-1", "row-3", "row-2"]);
  });

  it("applies a draft-only list (no request) move after move", () => {
    function Draft() {
      const [items, setItems] = useState(PEOPLE);
      return (
        <ReorderableList
          items={items}
          getId={(p) => p.id}
          getLabel={(p) => p.name}
          label="Draft order"
          savedMessage={null}
          onReorder={(ids) => setItems(ids.map((id) => PEOPLE.find((p) => p.id === id)!))}
          itemTestId={(p) => `row-${p.id}`}
          renderItem={(p) => <span>{p.name}</span>}
        />
      );
    }
    render(<Draft />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    expect(order()).toEqual(["row-3", "row-1", "row-2"]);
    expect(screen.queryByTestId("toast")).toBeNull();
  });

  it("shows no move controls to view-only staff", () => {
    render(<Harness save={vi.fn()} canReorder={false} />);
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Drag to move/ })).toBeNull();
    expect(screen.getByRole("list", { name: "People order" })).toBeTruthy();
  });
});
