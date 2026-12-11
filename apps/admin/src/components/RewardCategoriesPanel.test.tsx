// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import type { AdminRewardCategory } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";
import { RewardCategoriesPanel } from "./RewardCategoriesPanel";
import { SizeChips } from "./SizeChips";

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

function category(
  id: number,
  name: string,
  overrides: Partial<AdminRewardCategory> = {},
): AdminRewardCategory {
  return {
    id,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name,
    sort_order: id * 10,
    active: true,
    system: false,
    item_count: 0,
    in_use: false,
    updated_at: "2026-12-11T00:00:00Z",
    ...overrides,
  };
}

const LIST = [
  category(1, "Hats", { item_count: 3, in_use: true }),
  category(2, "Drinkware"),
  category(5, "Prize drawings", { slug: "raffle", system: true, in_use: true, item_count: 2 }),
];

function makeApi(list = LIST, canManage = true) {
  return {
    listRewardCategories: vi
      .fn()
      .mockResolvedValue({ reward_categories: list, can_manage: canManage }),
    createRewardCategory: vi.fn(async ({ name, active }: { name: string; active: boolean }) => ({
      reward_category: category(9, name, { active, sort_order: 90 }),
    })),
    updateRewardCategory: vi.fn(async (id: number, changes: Partial<AdminRewardCategory>) => ({
      reward_category: { ...list.find((c) => c.id === id)!, ...changes },
    })),
    deleteRewardCategory: vi.fn(async (id: number) => ({ deleted: true, id })),
    reorderRewardCategories: vi.fn(async (ids: number[]) => ({
      reward_categories: ids.map((id, i) => ({
        ...list.find((c) => c.id === id)!,
        sort_order: (i + 1) * 10,
      })),
      can_manage: true,
    })),
  } as unknown as AdminApiClient;
}

async function renderPanel(api = makeApi(), canManage = true, onDirtyChange = vi.fn()) {
  render(<RewardCategoriesPanel api={api} canManage={canManage} onDirtyChange={onDirtyChange} />);
  await screen.findByText("Drinkware");
  return api;
}

const rowFor = (slug: string) => screen.getByTestId(`reward-category-row-${slug}`);

describe("Rewards shop categories (slice C1-Shop)", () => {
  it("lists the categories in order with their item counts, and Prize drawings as built in", async () => {
    await renderPanel();
    const names = screen
      .getAllByTestId(/^reward-category-row-/)
      .map((row) => row.getAttribute("data-testid"));
    expect(names).toEqual([
      "reward-category-row-hats",
      "reward-category-row-drinkware",
      "reward-category-row-raffle",
    ]);
    expect(within(rowFor("hats")).getByTestId("reward-category-count").textContent).toBe("3 items");
    const drawings = rowFor("raffle");
    expect(drawings.textContent).toContain("Built in");
    expect(drawings.textContent).toContain("Prize drawings only");
    expect(within(drawings).queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(within(drawings).getByRole("button", { name: "Rename Prize drawings" })).toBeTruthy();
  });

  it("adds a category at the end", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "New category" }));
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: " Beach Gear " } });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    await waitFor(() =>
      expect(api.createRewardCategory).toHaveBeenCalledWith({ name: "Beach Gear", active: true }),
    );
    expect(await screen.findByText(/Added Beach Gear\. It's at the end of the list/)).toBeTruthy();
    const rows = screen.getAllByTestId(/^reward-category-row-/);
    expect(rows.at(-1)!.textContent).toContain("Beach Gear");
  });

  it("asks for a name before adding one", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "New category" }));
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.getByText("Give the category a name, like “Drinkware”.")).toBeTruthy();
    expect(api.createRewardCategory).not.toHaveBeenCalled();
  });

  it("renames, sending only what changed", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Rename Drinkware" }));
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Cups" } });
    fireEvent.click(screen.getByRole("button", { name: "Save category" }));
    await waitFor(() => expect(api.updateRewardCategory).toHaveBeenCalledWith(2, { name: "Cups" }));
    expect(await screen.findByText("Saved Cups.")).toBeTruthy();
  });

  it("asks before dropping an unsaved rename, and tells the screen it has unsaved changes", async () => {
    const onDirty = vi.fn();
    await renderPanel(makeApi(), true, onDirty);
    fireEvent.click(screen.getByRole("button", { name: "Rename Drinkware" }));
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Cups" } });
    await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(true));

    fireEvent.click(screen.getByRole("button", { name: "Rename Hats" }));
    expect(screen.getByText("Leave without saving?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Category name") as HTMLInputElement).value).toBe("Cups");

    fireEvent.click(screen.getByRole("button", { name: "Rename Hats" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect((screen.getByLabelText("Category name") as HTMLInputElement).value).toBe("Hats");
    await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(false));
  });

  it("refuses to delete a category items use, says why, and offers Hide", async () => {
    const api = await renderPanel();
    fireEvent.click(within(rowFor("hats")).getByRole("button", { name: "Delete Hats" }));
    const note = within(rowFor("hats")).getByTestId("reward-category-note");
    expect(note.textContent).toContain("3 items use this category, so it can't be deleted.");
    expect(note.textContent).toContain("Hide it instead");
    expect(api.deleteRewardCategory).not.toHaveBeenCalled();

    fireEvent.click(within(note).getByRole("button", { name: "Hide it" }));
    await waitFor(() =>
      expect(api.updateRewardCategory).toHaveBeenCalledWith(1, { active: false }),
    );
    expect(await screen.findByText("Hats is hidden. Its items still show under All.")).toBeTruthy();
  });

  it("deletes an unused category after asking", async () => {
    const api = await renderPanel();
    fireEvent.click(within(rowFor("drinkware")).getByRole("button", { name: "Delete Drinkware" }));
    expect(screen.getByText("Delete Drinkware?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete category" }));
    await waitFor(() => expect(api.deleteRewardCategory).toHaveBeenCalledWith(2));
    await waitFor(() => expect(screen.queryByTestId("reward-category-row-drinkware")).toBeNull());
  });

  it("moves a category with the arrows, sending the order it showed", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Move Drinkware up" }));
    await waitFor(() =>
      expect(api.reorderRewardCategories).toHaveBeenCalledWith([2, 1, 5], [1, 2, 5]),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId(/^reward-category-row-/)[0]!.textContent).toContain("Drinkware"),
    );
  });

  it("shows view-only staff the list with no buttons to change it", async () => {
    await renderPanel(makeApi(LIST, false), true);
    expect(screen.queryByRole("button", { name: "New category" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Rename/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Move/ })).toBeNull();
  });
});

describe("Rewards shop categories: replies that cross (CodeRabbit)", () => {
  it("lists a new category once when a Refresh already brought it in", async () => {
    let finishCreate: (v: unknown) => void = () => undefined;
    const created = category(9, "Beach Gear");
    const api = makeApi();
    (api.createRewardCategory as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => (finishCreate = resolve)),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "New category" }));
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Beach Gear" } });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    (api.listRewardCategories as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      reward_categories: [...LIST, created],
      can_manage: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByTestId("reward-category-row-beach-gear");
    finishCreate({ reward_category: created });
    await screen.findByText(/Added Beach Gear/);
    expect(screen.getAllByTestId("reward-category-row-beach-gear")).toHaveLength(1);
  });

  it("holds the row buttons while a rename saves, so their replies can't cross", async () => {
    const api = makeApi();
    (api.updateRewardCategory as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise(() => undefined),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Rename Drinkware" }));
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Cups" } });
    fireEvent.click(screen.getByRole("button", { name: "Save category" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Hide Drinkware" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    expect(
      (screen.getByRole("button", { name: "Delete Hats" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

function ChipsHarness({ initial = [] as string[] }) {
  const [sizes, setSizes] = useState(initial);
  const [draft, setDraft] = useState("");
  return (
    <>
      <SizeChips sizes={sizes} onChange={setSizes} draft={draft} onDraftChange={setDraft} />
      <output data-testid="saved">{JSON.stringify(sizes)}</output>
      <button type="button">Elsewhere</button>
    </>
  );
}

const saved = () => JSON.parse(screen.getByTestId("saved").textContent ?? "[]") as string[];
const common = (name: string) =>
  within(screen.getByTestId("size-chips-common")).getByRole("button", { name });

describe("Size chips (slice C1-Shop)", () => {
  it("toggles common sizes in place, in the order tapped, and takes them off again", () => {
    render(<ChipsHarness />);
    expect(screen.getByText("No sizes yet.")).toBeTruthy();
    const before = within(screen.getByTestId("size-chips-common"))
      .getAllByRole("button")
      .map((b) => b.textContent);
    fireEvent.click(common("M"));
    fireEvent.click(common("S"));
    fireEvent.click(common("One size"));
    expect(saved()).toEqual(["M", "S", "One size"]);
    // Nothing moves or disappears: the same buttons, now pressed.
    expect(
      within(screen.getByTestId("size-chips-common"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(before);
    expect(common("M").getAttribute("aria-pressed")).toBe("true");
    expect(common("L").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(common("S"));
    expect(saved()).toEqual(["M", "One size"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove size M" }));
    expect(saved()).toEqual(["One size"]);
  });

  it("offers XS to 3XL and One size, in a group with a legend and its help", () => {
    render(<ChipsHarness />);
    expect(
      within(screen.getByTestId("size-chips-common"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["XS", "S", "M", "L", "XL", "2XL", "3XL", "One size"]);
    const group = screen.getByRole("group", { name: "Sizes (optional)" });
    expect(group.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByTestId("size-chips-common").getAttribute("data-scroll-row")).toBe("true");
  });

  it("moves focus to the next chip after a remove, and to the size box after the last", async () => {
    render(<ChipsHarness initial={["S", "M"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove size S" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove size M" })),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove size M" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Another size")));
  });

  it("adds a typed size with Enter, the button, or by leaving the box, and refuses bad ones", () => {
    render(<ChipsHarness initial={["S"]} />);
    const input = screen.getByLabelText("Another size");
    fireEvent.change(input, { target: { value: "4XL" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(saved()).toEqual(["S", "4XL"]);
    expect((input as HTMLInputElement).value).toBe("");

    fireEvent.change(input, { target: { value: "32" } });
    fireEvent.blur(input);
    expect(saved()).toEqual(["S", "4XL", "32"]);

    fireEvent.change(input, { target: { value: "s" } });
    fireEvent.click(screen.getByRole("button", { name: "Add size" }));
    expect(screen.getByRole("alert").textContent).toBe("s is already added.");

    fireEvent.change(input, { target: { value: "Size #1" } });
    fireEvent.blur(input);
    expect(screen.getByRole("alert").textContent).toBe(
      "Use letters, numbers, spaces, dots, dashes or /.",
    );
    expect(saved()).toEqual(["S", "4XL", "32"]);
  });

  it("stops at 8 sizes and says why", () => {
    render(<ChipsHarness initial={["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"]} />);
    expect(screen.getByText(/That's the most an item can have \(8\)/)).toBeTruthy();
    expect((common("One size") as HTMLButtonElement).disabled).toBe(true);
    // A chosen one can still be taken off.
    expect((common("M") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText("Another size") as HTMLInputElement).disabled).toBe(true);
  });
});
