// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminRewardRules, AdminRewardsReport } from "../types/admin";
import { RewardRulesPanel } from "./RewardRulesPanel";
import { RewardsReportView } from "./RewardsReportView";

afterEach(cleanup);

function emptyReport(overrides: Partial<AdminRewardsReport> = {}): AdminRewardsReport {
  return {
    generated_at: "2026-12-12T02:00:00Z",
    week_starts_on: "2026-12-07",
    members: { total: 0, paused: 0, new_this_week: 0 },
    active: { last_30_days: 0, last_90_days: 0 },
    points_outstanding: 0,
    weeks: ["2026-12-07", "2026-11-30", "2026-11-23", "2026-11-16", "2026-11-09"].map((day, i) => ({
      week_starts_on: day,
      this_week: i === 0,
      scans: 0,
      points_issued: 0,
    })),
    batches: [],
    promotions: [],
    pickups_this_week: { booked: 0, collected: 0, no_show: 0, waiting_now: 0 },
    drawings: [],
    can_export_members: false,
    daily_points_cap: null,
    ...overrides,
  };
}

const BUSY = emptyReport({
  members: { total: 1250, paused: 3, new_this_week: 41 },
  active: { last_30_days: 610, last_90_days: 980 },
  points_outstanding: 182_400,
  batches: [
    {
      id: 1,
      label: "Synthetic December 12-packs",
      brand: "Synthetic Lager",
      cards: 500,
      points_each: 25,
      claimed: 120,
      claimed_this_week: 12,
      status: "live",
      created_at: "2026-12-01T00:00:00Z",
    },
  ],
  promotions: [
    {
      id: 2,
      title: "Synthetic Watch Party",
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2026-12-31T00:00:00Z",
      status: "running",
      claims: 340,
      members: 1,
    },
  ],
  drawings: [
    {
      id: 3,
      title: "Synthetic Cooler Drawing",
      draw_at: "2026-12-20T09:00:00Z",
      status: "open",
      entries: 88,
      members: 40,
    },
    {
      id: 4,
      title: "Synthetic Grill Drawing",
      draw_at: "2026-11-01T09:00:00Z",
      status: "waiting_to_draw",
      entries: 12,
      members: 9,
    },
    {
      id: 5,
      title: "Synthetic Draft Drawing",
      draw_at: null,
      status: "hidden",
      entries: 0,
      members: 0,
    },
  ],
  pickups_this_week: { booked: 9, collected: 5, no_show: 1, waiting_now: 4 },
  can_export_members: true,
  daily_points_cap: 1200,
});

function makeApi(report: AdminRewardsReport, extra: Partial<AdminApiClient> = {}) {
  return {
    getRewardsReport: vi.fn().mockResolvedValue(report),
    exportMembers: vi.fn().mockResolvedValue({
      blob: new Blob(["x"]),
      filename: "rewards-members.csv",
      contentType: "text/csv",
    }),
    ...extra,
  } as unknown as AdminApiClient;
}

describe("RewardsReportView", () => {
  it("shows honest zeros and a plain line when nothing has happened yet", async () => {
    render(<RewardsReportView api={makeApi(emptyReport())} />);
    expect((await screen.findByTestId("report-empty")).textContent).toContain("No members yet");
    const stats = screen.getByTestId("report-stats");
    expect(within(stats).getByText("Members").parentElement?.textContent).toContain("0None paused");
    expect(screen.getByText("No promotions in the last 90 days.")).toBeTruthy();
    expect(screen.getByText("No QR batches yet.")).toBeTruthy();
    expect(screen.getByText("No prize drawings in the last 90 days.")).toBeTruthy();
    expect(screen.getByText("This week").closest("li")?.textContent).toContain(
      "0 scans · 0 points",
    );
    expect(screen.getByTestId("report-daily-limit")?.textContent).toContain("Daily limit: none.");
    expect(screen.queryByText("Download the member list")).toBeNull();
  });

  it("shows the numbers in plain words, with thousands separators", async () => {
    render(<RewardsReportView api={makeApi(BUSY)} />);
    expect(await screen.findByText("1,250")).toBeTruthy();
    expect(screen.queryByTestId("report-empty")).toBeNull();
    expect(screen.getByText("3 accounts paused")).toBeTruthy();
    expect(screen.getByText("182,400")).toBeTruthy();
    expect(screen.getByText("120 of 500 scanned · 12 this week")).toBeTruthy();
    expect(screen.getByText("340 scans · 1 member")).toBeTruthy();
    expect(screen.getByText("88 entries · 40 members")).toBeTruthy();
    expect(screen.getByText("Waiting to be drawn")).toBeTruthy();
    expect(screen.getByText("Hidden")).toBeTruthy();
    expect(screen.getAllByText("Taking entries")).toHaveLength(1);
    expect(screen.getByTestId("report-daily-limit")?.textContent).toContain(
      "up to 1,200 points a day",
    );
  });

  it("leaves out QR batches for people who can't see them", async () => {
    render(<RewardsReportView api={makeApi(emptyReport({ batches: undefined }))} />);
    await screen.findByTestId("report-stats");
    expect(screen.queryByText("Claims by QR batch")).toBeNull();
  });

  it("says plainly when the report can't load, and tries again", async () => {
    const api = makeApi(emptyReport());
    (api.getRewardsReport as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("boom"));
    render(<RewardsReportView api={api} />);
    expect(await screen.findByText("We couldn't load the Rewards report. Try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("report-stats")).toBeTruthy();
  });

  it("downloads the member list with phone numbers hidden unless asked for", async () => {
    const api = makeApi(BUSY);
    // Under Vitest 4, URL is Node's: its createObjectURL exists but rejects jsdom's Blob.
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    try {
      render(<RewardsReportView api={api} />);
      const download = await screen.findByRole("button", { name: "Download the member list" });
      fireEvent.click(download);
      await waitFor(() =>
        expect(api.exportMembers).toHaveBeenCalledWith({ wholePhoneNumbers: false }),
      );
      expect(await screen.findByText(/last 4 digits only/)).toBeTruthy();

      fireEvent.click(screen.getByRole("switch"));
      fireEvent.click(screen.getByRole("button", { name: "Download the member list" }));
      await waitFor(() =>
        expect(api.exportMembers).toHaveBeenLastCalledWith({ wholePhoneNumbers: true }),
      );
      expect(await screen.findByText(/Keep the file somewhere safe/)).toBeTruthy();
      expect(createObjectURL).toHaveBeenCalledTimes(2);
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      for (const spy of [createObjectURL, revokeObjectURL, clickSpy]) spy.mockRestore();
    }
  });

  it("shows the API's words when a download is refused", async () => {
    const api = makeApi(BUSY, {
      exportMembers: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 429,
          error: "rate_limited",
          code: "rate_limited",
          message: "You've downloaded the member list 5 times in the last hour. Try again later.",
        }),
      ),
    });
    render(<RewardsReportView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Download the member list" }));
    expect(await screen.findByText(/5 times in the last hour/)).toBeTruthy();
  });
});

describe("RewardRulesPanel", () => {
  function rulesApi(cap: number | null) {
    const rules = (value: number | null): { reward_rules: AdminRewardRules } => ({
      reward_rules: { rewards_daily_points_cap: value, updated_at: "2026-12-12T00:00:00Z" },
    });
    return {
      getRewardRules: vi.fn().mockResolvedValue(rules(cap)),
      updateRewardRules: vi.fn(async (value: number | null) => rules(value)),
    } as unknown as AdminApiClient;
  }

  it("starts with no limit, saves a number with commas, and clears it again", async () => {
    const api = rulesApi(null);
    render(<RewardRulesPanel api={api} canManage />);
    const input = await screen.findByLabelText("Points a day");
    expect((input as HTMLInputElement).value).toBe("");
    fireEvent.change(input, { target: { value: "1,200" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Saved. Members can now use up to 1,200 points a day."),
    ).toBeTruthy();
    expect(api.updateRewardRules).toHaveBeenCalledWith(1200);

    fireEvent.change(screen.getByLabelText("Points a day"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved. There's no daily limit now.")).toBeTruthy();
    expect(api.updateRewardRules).toHaveBeenLastCalledWith(null);
  });

  it("refuses something that isn't a whole number of points without asking the API", async () => {
    const api = rulesApi(null);
    render(<RewardRulesPanel api={api} canManage />);
    fireEvent.change(await screen.findByLabelText("Points a day"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Type a whole number of points/)).toBeTruthy();
    expect(api.updateRewardRules).not.toHaveBeenCalled();
  });

  it("shows the limit without a box to change it for people who only view the shop", async () => {
    render(<RewardRulesPanel api={rulesApi(500)} canManage={false} />);
    expect(await screen.findByText(/up to 500 points a day/)).toBeTruthy();
    expect(screen.queryByLabelText("Points a day")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
