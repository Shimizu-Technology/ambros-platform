// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AuditLogEntry, AuditLogsResponse } from "../types/admin";
import { undersizedTargets } from "../test/touchTargets";
import { AuditLogsView } from "./AuditLogsView";

function entry(id: number, extra: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id,
    actor_staff_user_id: 3,
    actor_role: "owner",
    action: "staff.invited",
    target_type: "StaffUser",
    target_id: "12",
    metadata_json: { assignments: [{ role_slug: "island-manager", branch_id: 2 }] },
    request_id: "req-123",
    created_at: "2026-12-08T01:00:00Z",
    summary: "Sam Example invited Test Person (Island manager · Saipan Branch)",
    actor: { kind: "staff", name: "Sam Example", staff_user_id: 3 },
    area: { key: "staff", label: "Staff & roles" },
    automatic: false,
    known_action: true,
    ...extra,
  };
}

function page(entries: AuditLogEntry[], extra: Partial<AuditLogsResponse["pagination"]> = {}) {
  return {
    audit_logs: entries,
    pagination: { page: 1, per_page: 25, total_count: entries.length, total_pages: 1, ...extra },
    filters: {
      people: [
        { id: 3, name: "Sam Example" },
        { id: 4, name: "Ana Example" },
      ],
      areas: [],
    },
  } satisfies AuditLogsResponse;
}

function mockApi(response: AuditLogsResponse = page([entry(1)])) {
  const listAuditLogs = vi.fn().mockResolvedValue(response);
  return { api: { listAuditLogs } as unknown as AdminApiClient, listAuditLogs };
}

function setUrl(search: string) {
  window.history.replaceState(null, "", `/${search}`);
}

beforeEach(() => setUrl("?section=audit_logs"));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Text a person sees without opening anything: everything outside closed disclosures. */
function visibleText(root: HTMLElement) {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("details:not([open])").forEach((details) => {
    Array.from(details.children).forEach((child) => {
      if (child.tagName !== "SUMMARY") child.remove();
    });
  });
  return clone.textContent ?? "";
}

describe("AuditLogsView", () => {
  it("shows each change as a sentence under its Guam day, with the area and a short time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T20:00:00Z")); // Dec 10, 6 AM in Guam
    const { api } = mockApi(
      page([
        entry(1, { created_at: "2026-12-08T14:30:00Z" }), // Dec 9, 12:30 AM in Guam
        entry(2, {
          created_at: "2026-12-08T13:00:00Z", // Dec 8, 11:00 PM in Guam
          summary: "Ana Example added the brand Island Lager",
          area: { key: "ambros", label: "Ambros site" },
        }),
      ]),
    );
    render(<AuditLogsView api={api} />);

    expect(await screen.findByRole("heading", { name: "Activity log" })).toBeTruthy();
    const dec9 = await screen.findByRole("region", { name: "Yesterday" });
    expect(within(dec9).getByText(/Sam Example invited Test Person/)).toBeTruthy();
    expect(within(dec9).getByText("12:30 AM")).toBeTruthy();
    expect(within(dec9).getByText("Staff & roles")).toBeTruthy();
    const dec8 = screen.getByRole("region", { name: "Tue, Dec 8" });
    expect(within(dec8).getByText("Ana Example added the brand Island Lager")).toBeTruthy();
    expect(within(dec8).getByText("11:00 PM")).toBeTruthy();
    vi.useRealTimers();
  });

  it("shows no ids, Type#id or raw action names until Technical details is opened", async () => {
    const { api } = mockApi();
    const { container } = render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited Test Person/);

    const shown = visibleText(container);
    expect(shown).not.toMatch(/staff\.invited|StaffUser|#\d|req-123|role_slug/);

    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    fireEvent.click(within(details).getByText("Technical details"));
    expect(details.open).toBe(true);
    expect(visibleText(container)).toMatch(/staff\.invited/);
    expect(within(details).getByText("StaffUser 12")).toBeTruthy();
    expect(within(details).getByText("req-123")).toBeTruthy();
  });

  it("hides automatic entries by default and shows them, styled and folded, when switched on", async () => {
    const auto = (id: number) =>
      entry(id, {
        actor_staff_user_id: null,
        actor_role: "system",
        action: "preview.pii_purged",
        summary: "Automatic: removed old test data from the preview site",
        actor: { kind: "system", name: "Automatic" },
        area: { key: "system", label: "System" },
        automatic: true,
      });
    const { api, listAuditLogs } = mockApi();
    render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited/);
    expect(listAuditLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeAutomatic: false }),
    );

    listAuditLogs.mockResolvedValueOnce(page([auto(5), auto(6), auto(7), entry(8)]));
    const toggle = screen.getByRole("switch", { name: "Show automatic entries" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ includeAutomatic: true }),
      ),
    );
    expect(window.location.search).toContain("auto=1");
    const rows = await screen.findAllByTestId("activity-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.getAttribute("data-automatic")).toBe("true");
    expect(rows[0]!.className).toContain("bg-neutral-50");
    expect(rows[0]!.textContent).toContain("· 3 times");
    expect(rows[1]!.getAttribute("data-automatic")).toBeNull();
  });

  it("sends who, area and dates to the server and keeps them in the URL", async () => {
    const { api, listAuditLogs } = mockApi();
    render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited/);

    fireEvent.change(screen.getByLabelText("Who"), { target: { value: "4" } });
    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ actor: "4" })),
    );
    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "careers" } });
    fireEvent.change(screen.getByLabelText("When"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-05" } });

    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith({
        page: 1,
        actor: "4",
        area: "careers",
        from: "2026-12-01",
        to: "2026-12-05",
        includeAutomatic: false,
      }),
    );
    expect(window.location.search).toBe(
      "?section=audit_logs&who=4&area=careers&when=custom&from=2026-12-01&to=2026-12-05",
    );
  });

  it("opens with the filters already in the URL (reload) and follows Back", async () => {
    setUrl("?section=audit_logs&who=system&area=system&when=today");
    const { api, listAuditLogs } = mockApi();
    render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited/);

    expect(listAuditLogs).toHaveBeenCalledWith(
      expect.objectContaining({ actor: "system", area: "system", includeAutomatic: true }),
    );
    expect((screen.getByLabelText("Who") as HTMLSelectElement).value).toBe("system");
    expect((screen.getByLabelText("Area") as HTMLSelectElement).value).toBe("system");
    expect((screen.getByLabelText("When") as HTMLSelectElement).value).toBe("today");
    expect(screen.queryByRole("switch")).toBeNull();

    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "rewards" } });
    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ area: "rewards" })),
    );

    // Back: the browser restores the earlier URL and fires popstate.
    act(() => {
      setUrl("?section=audit_logs&who=system&area=system&when=today");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ area: "system" })),
    );
    expect((screen.getByLabelText("Area") as HTMLSelectElement).value).toBe("system");
  });

  it("pages older and newer through the URL", async () => {
    const pageOne = page([entry(1)], { page: 1, total_pages: 3, total_count: 60 });
    const pageTwo = page([entry(2, { summary: "Ana Example added the brand Island Lager" })], {
      page: 2,
      total_pages: 3,
      total_count: 60,
    });
    const { api, listAuditLogs } = mockApi(pageOne);
    listAuditLogs.mockImplementation(async (query: { page?: number }) =>
      query.page === 2 ? pageTwo : pageOne,
    );
    render(<AuditLogsView api={api} />);
    await screen.findByText("Page 1 of 3");
    expect((screen.getByRole("button", { name: "Newer" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    expect(await screen.findByText("Page 2 of 3")).toBeTruthy();
    expect(screen.getByText("Ana Example added the brand Island Lager")).toBeTruthy();
    expect(window.location.search).toContain("page=2");

    fireEvent.click(screen.getByRole("button", { name: "Newer" }));
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(window.location.search).not.toContain("page=");
  });

  it("clears the last filter's rows and pager when the new filter fails to load", async () => {
    const { api, listAuditLogs } = mockApi(page([entry(1)], { total_pages: 3, total_count: 60 }));
    render(<AuditLogsView api={api} />);
    await screen.findByText("Page 1 of 3");

    listAuditLogs.mockRejectedValueOnce(
      new AdminApiError({ status: 500, error: "server_error", code: "http_500", message: "x" }),
    );
    fireEvent.change(screen.getByLabelText("Who"), { target: { value: "4" } });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/Sam Example invited/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Older" })).toBeNull();
    // The Who picker keeps everyone, and the chosen person still reads by name.
    const who = screen.getByLabelText("Who") as HTMLSelectElement;
    expect(Array.from(who.options).map((o) => o.text)).toEqual([
      "Everyone",
      "Automatic",
      "Rewards members",
      "Sam Example",
      "Ana Example",
    ]);
    expect(who.selectedOptions[0]!.text).toBe("Ana Example");
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("says plainly when nothing matches, and when the log didn't load", async () => {
    const { api, listAuditLogs } = mockApi(page([]));
    render(<AuditLogsView api={api} />);
    expect(await screen.findByText(/Nothing has been changed yet/)).toBeTruthy();

    // Showing automatic entries is not a filter: an empty log still says nothing has changed.
    fireEvent.click(screen.getByRole("switch", { name: "Show automatic entries" }));
    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ includeAutomatic: true }),
      ),
    );
    expect(await screen.findByText(/Nothing has been changed yet/)).toBeTruthy();
    expect(screen.queryByText(/Nothing matches these filters/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "rewards" } });
    expect(await screen.findByText(/Nothing matches these filters/)).toBeTruthy();

    listAuditLogs.mockRejectedValueOnce(
      new AdminApiError({
        status: 500,
        error: "server_error",
        code: "http_500",
        message: "Request failed with status 500.",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toMatch(/500|status/);
  });

  it("marks Technical details as something to open, with a turning chevron", async () => {
    const { api } = mockApi();
    const { container } = render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited/);
    const summary = container.querySelector("summary")!;
    const chevron = within(summary).getByTestId("details-chevron");
    expect(chevron.getAttribute("aria-hidden")).toBe("true");
    expect(chevron.getAttribute("class")).toMatch(/group-open:rotate-90/);
    expect(chevron.getAttribute("class")).toMatch(/motion-reduce:transition-none/);
    expect(summary.closest("details")!.className).toMatch(/(^|\s)group(\s|$)/);
  });

  it("adds no history entry and refetches nothing when the same choice is picked again", async () => {
    setUrl("?section=audit_logs&who=4");
    const { api, listAuditLogs } = mockApi();
    render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited/);
    const pushState = vi.spyOn(window.history, "pushState");
    const calls = listAuditLogs.mock.calls.length;

    fireEvent.change(screen.getByLabelText("Who"), { target: { value: "4" } });
    expect(pushState).not.toHaveBeenCalled();
    expect(listAuditLogs.mock.calls.length).toBe(calls);

    fireEvent.change(screen.getByLabelText("Who"), { target: { value: "3" } });
    expect(pushState).toHaveBeenCalledTimes(1);
  });

  it("names a person no longer listed plainly, even after a failed load", async () => {
    setUrl("?section=audit_logs&who=99");
    const { api, listAuditLogs } = mockApi();
    render(<AuditLogsView api={api} />);
    await screen.findByText(/Sam Example invited/);
    const who = screen.getByLabelText("Who") as HTMLSelectElement;
    expect(who.selectedOptions[0]!.text).toBe("A person no longer listed");

    listAuditLogs.mockRejectedValueOnce(
      new AdminApiError({ status: 500, error: "server_error", code: "http_500", message: "x" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(who.selectedOptions[0]!.text).toBe("A person no longer listed");
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("keeps every control at 44px or more", async () => {
    const { api } = mockApi(page([entry(1)], { total_pages: 2, total_count: 30 }));
    const { container } = render(<AuditLogsView api={api} />);
    await screen.findByText("Page 1 of 2");
    expect(undersizedTargets(container)).toEqual([]);
    const summary = container.querySelector("summary")!;
    expect(summary.className).toContain("min-h-11");
  });
});
