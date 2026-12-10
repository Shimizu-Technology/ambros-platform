// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminRewardQrBatch, AdminRewardQrBatchesResponse } from "../types/admin";
import { guamDatePlus } from "../lib/guamDate";
import { RewardQrBatchesView } from "./RewardQrBatchesView";

afterEach(cleanup);

const batch: AdminRewardQrBatch = {
  id: 7,
  public_reference: "QRB-SYNTH001",
  label: "Synthetic 12-pack demo",
  brand: { id: 3, name: "Synthetic Lager", slug: "synthetic-lager" },
  points_value: 10,
  codes_count: 3,
  claimed_count: 1,
  status: "active",
  expires_at: "2027-03-01T13:59:59Z",
  expires_on: "2027-03-01",
  pdf_generated_at: "2026-12-09T00:00:00Z",
  voided_at: null,
  created_at: "2026-12-09T00:00:00Z",
};

const listResponse: AdminRewardQrBatchesResponse = {
  reward_qr_batches: [batch],
  eligible_brands: [{ id: 3, name: "Synthetic Lager", slug: "synthetic-lager" }],
  limits: { codes_count: { min: 3, max: 5 }, points_value: { min: 1, max: 1000 } },
};

function makeApi(overrides: Partial<AdminApiClient> = {}) {
  return {
    listRewardQrBatches: vi.fn().mockResolvedValue(listResponse),
    createRewardQrBatch: vi.fn().mockResolvedValue({
      reward_qr_batch: { ...batch, id: 8, public_reference: "QRB-SYNTH002", claimed_count: 0 },
      pdf: { filename: "cards.pdf", content_type: "application/pdf", base64: btoa("%PDF-1.4 x") },
    }),
    voidRewardQrBatch: vi.fn().mockResolvedValue({ reward_qr_batch: { ...batch, status: "void" } }),
    ...overrides,
  } as unknown as AdminApiClient;
}

describe("RewardQrBatchesView", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:x"),
    });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  it("lists batches with claimed counts and offers only the eligible brands", async () => {
    render(<RewardQrBatchesView api={makeApi()} />);
    expect(await screen.findByText(/1 of 3 claimed/)).toBeTruthy();
    const brandSelect = screen.getByLabelText("Brand") as HTMLSelectElement;
    expect(Array.from(brandSelect.options).map((o) => o.textContent)).toEqual([
      "Choose a brand…",
      "Synthetic Lager",
    ]);
    const countSelect = screen.getByLabelText("Cards on the sheet") as HTMLSelectElement;
    expect(Array.from(countSelect.options).map((o) => o.value)).toEqual(["3", "4", "5"]);
  });

  it("creates a batch, downloads the PDF once and keeps no copy of it", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByText(/1 of 3 claimed/);

    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Synthetic run" } });
    fireEvent.click(screen.getByRole("button", { name: /Create sheet/ }));

    await waitFor(() =>
      expect(api.createRewardQrBatch).toHaveBeenCalledWith({
        brand_id: 3,
        label: "Synthetic run",
        points_value: 10,
        codes_count: 3,
        expires_on: guamDatePlus(90),
      }),
    );
    expect(await screen.findByTestId("qr-batch-created")).toBeTruthy();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /download again/i })).toBeNull();
  });

  it("shows the API's refusal (for example a 403) without crashing", async () => {
    const api = makeApi({
      createRewardQrBatch: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "forbidden",
          code: "insufficient_role",
          message: "Super Admin or Marketing access is required to manage Rewards QR batches.",
        }),
      ),
    });
    render(<RewardQrBatchesView api={api} />);
    await screen.findByText(/1 of 3 claimed/);
    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /Create sheet/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Marketing access is required/);
  });

  it("voids only after a confirm step", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByText(/1 of 3 claimed/);

    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    expect(api.voidRewardQrBatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Void unclaimed cards/ }));
    await waitFor(() => expect(api.voidRewardQrBatch).toHaveBeenCalledWith(7));
  });

  it("ignores an older list response that resolves after a newer one", async () => {
    let resolveStale: (value: AdminRewardQrBatchesResponse) => void = () => {};
    const stale = new Promise<AdminRewardQrBatchesResponse>((resolve) => {
      resolveStale = resolve;
    });
    const voided: AdminRewardQrBatchesResponse = {
      ...listResponse,
      reward_qr_batches: [{ ...batch, status: "void", voided_at: "2026-12-09T01:00:00Z" }],
    };
    const listRewardQrBatches = vi
      .fn()
      .mockResolvedValueOnce(listResponse) // first load
      .mockReturnValueOnce(stale) // Refresh: still in flight
      .mockResolvedValueOnce(voided); // reload after the void
    const api = makeApi({ listRewardQrBatches });
    render(<RewardQrBatchesView api={api} />);
    await screen.findByText(/1 of 3 claimed/);

    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    fireEvent.click(screen.getByRole("button", { name: /Void unclaimed cards/ }));
    expect(await screen.findByText("void")).toBeTruthy();

    resolveStale(listResponse); // the older Refresh answers last, still "active"
    await act(async () => {
      await stale;
    });
    expect(screen.getByText("void")).toBeTruthy();
    expect(screen.queryByText("active")).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
    expect(listRewardQrBatches).toHaveBeenCalledTimes(3);
  });

  it("computes Guam dates across the UTC day line", () => {
    // 2026-12-09 15:00 UTC is already 2026-12-10 in Guam (UTC+10).
    expect(guamDatePlus(0, new Date("2026-12-09T15:00:00Z"))).toBe("2026-12-10");
    expect(guamDatePlus(30, new Date("2026-12-09T15:00:00Z"))).toBe("2027-01-09");
  });
});
