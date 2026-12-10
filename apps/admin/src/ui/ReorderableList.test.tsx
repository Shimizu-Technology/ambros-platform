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
    await waitFor(() =>
      expect(screen.getByTestId("reorder-announcement").textContent).toBe(
        "Synthetic Cy is now 1st of 3.",
      ),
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
    // The reload takes a real network wait, not a microtask.
    let reloaded = false;
    const reload = vi.fn(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            reloaded = true;
            resolve();
          }, 30),
        ),
    );
    render(<Harness save={save} onListChanged={reload} />);

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    await waitFor(() => expect(reloaded).toBe(true));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
    );
    expect(reload).toHaveBeenCalledTimes(1);
    expect(order()).toEqual(["row-1", "row-2", "row-3"]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says to reload the page when the reload after list_changed fails", async () => {
    const save = vi
      .fn()
      .mockRejectedValue(
        new AdminApiError({ status: 409, error: "conflict", code: "list_changed", message: "x" }),
      );
    const reload = vi.fn().mockRejectedValue(new TypeError("offline"));
    render(<Harness save={save} onListChanged={reload} />);

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Someone else changed this list at the same time. Reload the page and try again.",
      ),
    );
    expect(screen.getByRole("alert").textContent).not.toContain("We reloaded it");
    // The alert announces it; the status region stays quiet, so it isn't read out twice.
    expect(screen.getByTestId("reorder-announcement").textContent).toBe("");
  });

  it("says 'We reloaded it' only after the reload works, and stays busy until then", async () => {
    const save = vi
      .fn()
      .mockRejectedValue(
        new AdminApiError({ status: 409, error: "conflict", code: "list_changed", message: "x" }),
      );
    let finishReload: () => void = () => {};
    const reload = vi.fn(() => new Promise<void>((resolve) => (finishReload = resolve)));
    render(<Harness save={save} onListChanged={reload} />);

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // Still reloading: the message says so, nothing claims the list was reloaded yet, and the
    // list is busy.
    expect(screen.getByRole("alert").textContent).toContain("Reloading it…");
    expect(screen.getByRole("alert").textContent).not.toContain("We reloaded it");
    expect(screen.getByTestId("reorder-announcement").textContent).toBe("");
    expect(screen.getByRole("list", { name: "People order" }).getAttribute("aria-busy")).toBe(
      "true",
    );

    await act(async () => finishReload());
    expect(screen.getByRole("alert").textContent).toContain("We reloaded it");
    expect(screen.getByTestId("reorder-announcement").textContent).toBe("");
    expect(screen.getByRole("list", { name: "People order" }).getAttribute("aria-busy")).toBeNull();
  });

  it("leaves focus alone when it moved into an inline form while the move was saving", async () => {
    let finish: () => void = () => {};
    function WithEditor() {
      const [items, setItems] = useState(PEOPLE);
      return (
        <ReorderableList
          items={items}
          getId={(p) => p.id}
          getLabel={(p) => p.name}
          label="People order"
          onReorder={async (ids) => {
            await new Promise<void>((resolve) => (finish = resolve));
            setItems(ids.map((id) => PEOPLE.find((p) => p.id === id)!));
          }}
          renderItem={(p) => <span>{p.name}</span>}
          renderBelow={(p) =>
            p.id === 1 ? <input aria-label="Editor note" defaultValue="" /> : null
          }
        />
      );
    }
    render(<WithEditor />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    const note = screen.getByRole("textbox", { name: "Editor note" });
    note.focus();
    await act(async () => finish());
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Editor note" }));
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

/** A draft list (like the homepage mosaic) whose items can also be added or removed. */
function EditableDraft() {
  const [items, setItems] = useState(PEOPLE);
  return (
    <>
      <button type="button" onClick={() => setItems((prev) => prev.slice(1))}>
        Remove first
      </button>
      <button
        type="button"
        onClick={() => setItems((prev) => [...prev, { id: 4, name: "Synthetic Dee" }])}
      >
        Add Dee
      </button>
      <button type="button" onClick={() => setItems(PEOPLE)}>
        Reset
      </button>
      <ReorderableList
        items={items}
        getId={(p) => p.id}
        getLabel={(p) => p.name}
        label="Draft order"
        savedMessage="Order changed."
        onReorder={(ids) =>
          setItems((prev) => ids.flatMap((id) => prev.filter((p) => p.id === id)))
        }
        itemTestId={(p) => `row-${p.id}`}
        renderItem={(p) => <span>{p.name}</span>}
      />
    </>
  );
}

describe("ReorderableList after the list changes under it", () => {
  for (const [change, button] of [
    ["removing an item", "Remove first"],
    ["adding an item", "Add Dee"],
  ] as const) {
    it(`drops Undo after ${change}, so an old order is never put back`, () => {
      render(<EditableDraft />);
      fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      expect(screen.queryByTestId("toast")).toBeNull();
    });
  }

  it("drops Undo after a form Reset puts back an older order with the same items", () => {
    render(<EditableDraft />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(order()).toEqual(["row-1", "row-2", "row-3"]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("puts focus on the moved row's usable arrow when a rejected move and reload leave it at the end", async () => {
    let items = PEOPLE;
    function Reloading() {
      const [list, setList] = useState(items);
      return (
        <ReorderableList
          items={list}
          getId={(p) => p.id}
          getLabel={(p) => p.name}
          label="People order"
          onReorder={async () => {
            throw new AdminApiError({
              status: 409,
              error: "conflict",
              code: "list_changed",
              message: "x",
            });
          }}
          onListChanged={async () => {
            // Someone else put Ben last.
            items = [PEOPLE[0]!, PEOPLE[2]!, PEOPLE[1]!];
            setList(items);
          }}
          itemTestId={(p) => `row-${p.id}`}
          renderItem={(p) => <span>{p.name}</span>}
        />
      );
    }
    render(<Reloading />);
    const up = screen.getByRole("button", { name: "Move Synthetic Ben up" });
    up.focus();
    fireEvent.click(up);
    await waitFor(() => expect(order()).toEqual(["row-1", "row-3", "row-2"]));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Move Synthetic Ben up" }),
      ),
    );
  });

  it("hides the arrows and drag handle when there is only one item", () => {
    render(
      <ReorderableList
        items={[PEOPLE[0]!]}
        getId={(p) => p.id}
        getLabel={(p) => p.name}
        label="One person"
        onReorder={vi.fn()}
        renderItem={(p) => <span>{p.name}</span>}
      />,
    );
    expect(screen.getByText("Synthetic Ana")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Drag to move/ })).toBeNull();
  });

  it("keeps one reorder toast on the page when two lists are moved", async () => {
    function Two() {
      const [a, setA] = useState(PEOPLE);
      const [b, setB] = useState(PEOPLE.map((p) => ({ ...p, id: p.id + 10 })));
      return (
        <>
          <ReorderableList
            items={a}
            getId={(p) => p.id}
            getLabel={(p) => `Guam ${p.name}`}
            label="Guam"
            savedMessage="Guam order saved."
            onReorder={async (ids) => setA(ids.map((id) => a.find((p) => p.id === id)!))}
            renderItem={(p) => <span>{p.name}</span>}
          />
          <ReorderableList
            items={b}
            getId={(p) => p.id}
            getLabel={(p) => `Saipan ${p.name}`}
            label="Saipan"
            savedMessage="Saipan order saved."
            onReorder={async (ids) => setB(ids.map((id) => b.find((p) => p.id === id)!))}
            renderItem={(p) => <span>{p.name}</span>}
          />
        </>
      );
    }
    render(<Two />);
    fireEvent.click(screen.getByRole("button", { name: "Move Guam Synthetic Cy up" }));
    await waitFor(() => expect(screen.getByTestId("toast").textContent).toContain("Guam"));
    fireEvent.click(screen.getByRole("button", { name: "Move Saipan Synthetic Cy up" }));
    await waitFor(() =>
      expect(screen.getByTestId("toast").textContent).toContain("Saipan order saved."),
    );
    expect(screen.getAllByTestId("toast")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
  });

  it("keeps focus in its own list when another list on the page uses the same ids", () => {
    function Pair() {
      const [a, setA] = useState(PEOPLE);
      const [b, setB] = useState(PEOPLE);
      const list = (items: Person[], set: (next: Person[]) => void, prefix: string) => (
        <ReorderableList
          items={items}
          getId={(p) => p.id}
          getLabel={(p) => `${prefix} ${p.name}`}
          label={prefix}
          savedMessage={null}
          onReorder={(ids) => set(ids.map((id) => PEOPLE.find((p) => p.id === id)!))}
          renderItem={(p) => <span>{p.name}</span>}
        />
      );
      return (
        <>
          {list(a, setA, "First")}
          {list(b, setB, "Second")}
        </>
      );
    }
    render(<Pair />);
    const up = screen.getByRole("button", { name: "Move Second Synthetic Cy up" });
    up.focus();
    fireEvent.click(up);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Second Synthetic Cy up" }),
    );
  });

  it("an unmounted list whose request settles late doesn't close another list's Undo", async () => {
    let finishFirst: () => void = () => {};
    function Pair() {
      const [showFirst, setShowFirst] = useState(true);
      const [b, setB] = useState(PEOPLE.map((p) => ({ ...p, id: p.id + 10 })));
      return (
        <>
          <button type="button" onClick={() => setShowFirst(false)}>
            Hide first
          </button>
          {showFirst ? (
            <ReorderableList
              items={PEOPLE}
              getId={(p) => p.id}
              getLabel={(p) => `Guam ${p.name}`}
              label="Guam"
              onReorder={() => new Promise<void>((resolve) => (finishFirst = resolve))}
              renderItem={(p) => <span>{p.name}</span>}
            />
          ) : null}
          <ReorderableList
            items={b}
            getId={(p) => p.id}
            getLabel={(p) => `Saipan ${p.name}`}
            label="Saipan"
            savedMessage="Saipan order saved."
            onReorder={async (ids) => setB(ids.map((id) => b.find((p) => p.id === id)!))}
            renderItem={(p) => <span>{p.name}</span>}
          />
        </>
      );
    }
    render(<Pair />);
    fireEvent.click(screen.getByRole("button", { name: "Move Guam Synthetic Cy up" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide first" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Saipan Synthetic Cy up" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy());

    await act(async () => finishFirst());
    expect(screen.getByTestId("toast").textContent).toContain("Saipan order saved.");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("announces the place from the list as it renders after the save, not from the ids sent", async () => {
    function Growing() {
      const [items, setItems] = useState(PEOPLE);
      return (
        <ReorderableList
          items={items}
          getId={(p) => p.id}
          getLabel={(p) => p.name}
          label="People order"
          onReorder={async (ids) => {
            // Someone added Dee while the move was saving; the reply keeps her at the end.
            setItems([
              ...ids.map((id) => PEOPLE.find((p) => p.id === id)!),
              { id: 4, name: "Synthetic Dee" },
            ]);
          }}
          renderItem={(p) => <span>{p.name}</span>}
        />
      );
    }
    render(<Growing />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    await waitFor(() =>
      expect(screen.getByTestId("reorder-announcement").textContent).toBe(
        "Synthetic Cy is now 2nd of 4.",
      ),
    );
  });

  it("leaves focus on another row's arrow that the person moved to while the save was out", async () => {
    let finish: () => void = () => {};
    render(<Harness save={() => new Promise<void>((resolve) => (finish = resolve))} />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    const other = screen.getByRole("button", { name: "Move Synthetic Ana down" });
    other.focus();
    await act(async () => finish());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Synthetic Ana down" }),
    );
  });

  it("a list unmounted while its move was out doesn't reload when the late answer is a conflict", async () => {
    let answer: (err: unknown) => void = () => {};
    const reload = vi.fn();
    function Toggle() {
      const [show, setShow] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setShow(false)}>
            Leave
          </button>
          {show ? (
            <ReorderableList
              items={PEOPLE}
              getId={(p) => p.id}
              getLabel={(p) => p.name}
              label="People order"
              onReorder={() => new Promise<void>((_resolve, reject) => (answer = reject))}
              onListChanged={reload}
              renderItem={(p) => <span>{p.name}</span>}
            />
          ) : null}
        </>
      );
    }
    render(<Toggle />);
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await act(async () =>
      answer(
        new AdminApiError({ status: 409, error: "conflict", code: "list_changed", message: "x" }),
      ),
    );
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("restarts the toast timer on each move, even when the message repeats", async () => {
    vi.useFakeTimers();
    try {
      // A draft list applies moves in the same tick, so the repeated message alone would not
      // restart the timer.
      render(<EditableDraft />);
      fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Cy up" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      // 9s after the first move but 3s after the second: the 8s toast is still up.
      expect(screen.getByTestId("toast").textContent).toContain("Order changed.");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5500);
      });
      expect(screen.queryByTestId("toast")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
