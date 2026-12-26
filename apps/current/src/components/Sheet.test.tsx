// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { setPendingScanCode } from "../lib/scanCode";
import { App } from "../App";
import { createFixtureClients } from "../data/clients";

afterEach(() => {
  cleanup();
  setPendingScanCode(null);
  vi.restoreAllMocks();
});

function visit(path: string) {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  let navigate: NavigateFunction;
  function RouteProbe() {
    navigate = useNavigate();
    const location = useLocation();
    return (
      <output>
        {location.pathname}
        {location.search}
      </output>
    );
  }
  render(
    <MemoryRouter initialEntries={["/", path]}>
      <RouteProbe />
      <App clients={createFixtureClients()} />
    </MemoryRouter>,
  );
  return (delta: number) =>
    act(async () => {
      await navigate(delta);
    });
}

it("Back and Forward change just the event sheet and return focus to its row", async () => {
  const go = visit("/events");
  const row = await screen.findByTestId("event-row-drop-popup");
  row.focus();
  fireEvent.click(row);
  await screen.findByRole("dialog");
  for (const delta of [-1, 1, -1]) {
    await go(delta);
    expect(screen.getByText("/events")).toBeTruthy();
    expect(Boolean(screen.queryByRole("dialog"))).toBe(delta === 1);
    if (delta === -1) expect(document.activeElement).toBe(row);
  }
});

it.each([
  ["/events/drop-popup?ref=test", "/events?ref=test"],
  ["/rewards/items/bl-summer-tee", "/rewards"],
])("Back from %s reaches its parent list", async (path, parent) => {
  const go = visit(path);
  await screen.findByRole("dialog");
  await go(-1);
  expect(screen.getByText(parent)).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["Terms", "Privacy Policy"])(
  "returns from %s to the filled Join form, then the selected item",
  async (link) => {
    const go = visit("/rewards/items/bl-summer-tee");
    const size = await screen.findByRole("button", { name: "M" });
    fireEvent.click(size);
    const join = screen.getByRole("button", { name: "Join Rewards to redeem" });
    join.focus();
    fireEvent.click(join);
    const form = await screen.findByTestId("join-form");
    const fields = [
      "Mobile number",
      "Month, 2 digits",
      "Day, 2 digits",
      "Year, 4 digits",
      "Email (optional)",
    ];
    const values = ["6710000000", "01", "15", "1990", "test@example.invalid"];
    fields.forEach((label, i) =>
      fireEvent.change(within(form).getByLabelText(label), { target: { value: values[i] } }),
    );
    fireEvent.click(within(form).getAllByRole("checkbox")[0]!);
    fireEvent.click(within(screen.getByTestId("join-agreement")).getByRole("link", { name: link }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await go(-1);
    const restored = screen.getByRole("dialog");
    expect(
      fields.map((label) => (within(restored).getByLabelText(label) as HTMLInputElement).value),
    ).toEqual(["(671) 000-0000", ...values.slice(1)]);
    expect(
      within(restored)
        .getAllByRole("checkbox")
        .map((el) => (el as HTMLInputElement).checked),
    ).toEqual([true, false, false]);
    await go(-1);
    expect(document.activeElement).toBe(join);
    expect(size.getAttribute("aria-pressed")).toBe("true");
    await go(-1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("/rewards")).toBeTruthy();
  },
);

it.each(["Sign in", "Join", "Type the code instead"])(
  "Back closes %s on Scan and restores its opener",
  async (name) => {
    const go = visit("/scan");
    const opener = await screen.findByRole("button", { name });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog");
    if (name === "Join") {
      fireEvent.change(within(dialog).getByLabelText("Year, 4 digits"), {
        target: { value: "1990" },
      });
    }
    await go(-1);
    expect(screen.getByText("/scan")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    if (name === "Join") {
      await go(1);
      expect((screen.getByLabelText("Year, 4 digits") as HTMLInputElement).value).toBe("");
    }
  },
);

it("returning to a held scan does not prompt over the existing Join form", async () => {
  setPendingScanCode("legacy:SYN-aBc123456789");
  const go = visit("/scan");
  await screen.findByTestId("join-form");
  fireEvent.change(screen.getByLabelText("Year, 4 digits"), { target: { value: "1990" } });
  fireEvent.click(
    within(screen.getByTestId("join-agreement")).getByRole("link", { name: "Terms" }),
  );
  await screen.findByText("/terms");
  await go(-1);
  expect(
    (
      within(screen.getByRole("dialog")).getByRole("textbox", {
        name: "Year, 4 digits",
      }) as HTMLInputElement
    ).value,
  ).toBe("1990");
  await go(-1);
  expect(screen.queryByRole("dialog")).toBeNull();
});
