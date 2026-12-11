// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminRewardQrBatch, AdminRewardQrBatchesResponse } from "../types/admin";
import { guamDatePlus } from "../lib/guamDate";
import { RewardQrBatchesView } from "./RewardQrBatchesView";

afterEach(cleanup);

const batch: AdminRewardQrBatch = {
  id: 7,
  public_reference: "QRB-SYNTH001",
  label: "Synthetic 12-pack run",
  note: null,
  brand: { id: 3, name: "Synthetic Lager", slug: "synthetic-lager" },
  points_value: 10,
  codes_count: 3000,
  claimed_count: 1200,
  points_issued: 12000,
  claims_last_7_days: 140,
  last_claimed_at: "2026-12-10T02:00:00Z",
  status: "active",
  print_format: "pdf",
  print_status: "ready",
  print_file_expires_at: "2026-12-11T02:00:00Z",
  print_downloaded_at: null,
  print_downloaded_by: null,
  expires_at: "2027-03-01T13:59:59Z",
  expires_on: "2027-03-01",
  latest_expires_on: "2028-12-09",
  pdf_generated_at: "2026-12-10T02:00:00Z",
  voided_at: null,
  created_at: "2026-12-09T00:00:00Z",
};

const listResponse: AdminRewardQrBatchesResponse = {
  reward_qr_batches: [batch],
  eligible_brands: [{ id: 3, name: "Synthetic Lager", slug: "synthetic-lager" }],
  can_manage: true,
  limits: {
    codes_count: { min: 1, max: 5000 },
    pdf_codes_count: { max: 1000 },
    points_value: { min: 1, max: 1000 },
    note: { max: 500 },
    file_hours: 24,
  },
};

function makeApi(overrides: Partial<AdminApiClient> = {}) {
  return {
    listRewardQrBatches: vi.fn().mockResolvedValue(listResponse),
    createRewardQrBatch: vi.fn().mockResolvedValue({
      reward_qr_batch: {
        ...batch,
        id: 8,
        public_reference: "QRB-SYNTH002",
        claimed_count: 0,
        print_status: "queued",
      },
    }),
    proofRewardQrCard: vi.fn().mockResolvedValue({
      pdf: { filename: "sample.pdf", content_type: "application/pdf", base64: btoa("%PDF-1.4 x") },
    }),
    downloadRewardQrBatchFile: vi.fn().mockResolvedValue({
      download_url: "https://private-storage.example.test/qr-print/x.pdf?sig=1",
      filename: "current-guam-qr-cards-qrb-synth001.pdf",
      content_type: "application/pdf",
      expires_in: 120,
      reward_qr_batch: {
        ...batch,
        print_status: "downloaded",
        print_downloaded_at: "2026-12-10T03:00:00Z",
      },
    }),
    updateRewardQrBatchNote: vi.fn().mockResolvedValue({
      reward_qr_batch: { ...batch, note: "Harmon warehouse, pallet 3" },
    }),
    extendRewardQrBatch: vi.fn().mockResolvedValue({
      reward_qr_batch: { ...batch, expires_on: "2027-06-01" },
    }),
    voidRewardQrBatch: vi.fn().mockResolvedValue({ reward_qr_batch: { ...batch, status: "void" } }),
    ...overrides,
  } as unknown as AdminApiClient;
}

describe("RewardQrBatchesView", () => {
  let clicked: HTMLAnchorElement[];
  beforeEach(() => {
    clicked = [];
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:x"),
    });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this);
    });
  });

  it("lists batches with their claim pace and offers only the eligible brands", async () => {
    render(<RewardQrBatchesView api={makeApi()} />);
    const pace = await screen.findByTestId("qr-batch-pace");
    expect(pace.textContent).toBe(
      "1,200 of 3,000 claimed · 12,000 points given · 140 in the last 7 days · last claim Dec 10, 2026",
    );
    expect(screen.getByTestId("qr-batch-file").textContent).toMatch(/ready\. Download it once/);
    const brandSelect = screen.getByLabelText("Brand") as HTMLSelectElement;
    expect(Array.from(brandSelect.options).map((o) => o.textContent)).toEqual([
      "Choose a brand…",
      "Synthetic Lager",
    ]);
    const cards = screen.getByLabelText("Number of cards") as HTMLInputElement;
    // A printable PDF stops at 1,000 cards; a print shop file goes to 5,000.
    expect(cards.max).toBe("1000");
    expect(
      screen.getByText(
        /Up to 1,000 cards as a printable PDF, or up to 5,000 as a file for a print shop/,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Print shop CSV" }));
    expect(cards.max).toBe("5000");
  });

  it("makes a batch with its file type and note; the file comes later, nothing downloads now", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");

    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Synthetic run" } });
    fireEvent.change(screen.getByLabelText("Number of cards"), { target: { value: "5000" } });
    fireEvent.change(screen.getByLabelText(/Where it's going/), {
      target: { value: " Harmon warehouse " },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Print shop CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "Make batch" }));

    await waitFor(() =>
      expect(api.createRewardQrBatch).toHaveBeenCalledWith({
        brand_id: 3,
        label: "Synthetic run",
        note: "Harmon warehouse",
        points_value: 10,
        codes_count: 5000,
        print_format: "csv",
        expires_on: guamDatePlus(90),
      }),
    );
    expect((await screen.findByTestId("qr-batch-created")).textContent).toMatch(/QRB-SYNTH002/);
    expect(clicked).toHaveLength(0);
  });

  it("refuses a card count over the limit for the chosen file before asking the API", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");
    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Too many" } });
    fireEvent.change(screen.getByLabelText("Number of cards"), { target: { value: "1001" } });
    fireEvent.submit(screen.getByRole("form", { name: "Make a batch of QR cards" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Up to 1,000 cards as a printable PDF, or up to 5,000 as a file for a print shop/,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Print shop CSV" }));
    fireEvent.change(screen.getByLabelText("Number of cards"), { target: { value: "5001" } });
    fireEvent.submit(screen.getByRole("form", { name: "Make a batch of QR cards" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/up to 5,000/);
    expect(api.createRewardQrBatch).not.toHaveBeenCalled();
  });

  it("shows no form or actions until the list says this person may change things", () => {
    render(
      <RewardQrBatchesView
        api={makeApi({ listRewardQrBatches: vi.fn(() => new Promise<never>(() => {})) })}
      />,
    );
    expect(screen.getByText("Loading QR card batches…")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Make a batch of QR cards" })).toBeNull();
  });

  it("prints a sample card", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");
    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Print a sample card" }));
    await waitFor(() =>
      expect(api.proofRewardQrCard).toHaveBeenCalledWith({
        brand_id: 3,
        points_value: 10,
        expires_on: guamDatePlus(90),
      }),
    );
    await waitFor(() => expect(clicked.map((a) => a.download)).toEqual(["sample.pdf"]));
  });

  it("downloads the card file once, only after a confirm, and then offers no second download", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");

    fireEvent.click(screen.getByRole("button", { name: "Download card file" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toMatch(/downloads once/);
    expect(api.downloadRewardQrBatchFile).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Download now" }));

    await waitFor(() => expect(api.downloadRewardQrBatchFile).toHaveBeenCalledWith(7));
    await waitFor(() =>
      expect(clicked.map((a) => a.href)).toEqual([
        "https://private-storage.example.test/qr-print/x.pdf?sig=1",
      ]),
    );
    expect(screen.getByTestId("qr-batch-file").textContent).toMatch(/can't be downloaded again/);
    expect(screen.queryByRole("button", { name: "Download card file" })).toBeNull();
  });

  it("shows the API's refusal for a download and reloads the list", async () => {
    const api = makeApi({
      downloadRewardQrBatchFile: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 409,
          error: "conflict",
          code: "reward_qr_file_already_downloaded",
          message: "The card file was already downloaded once.",
        }),
      ),
    });
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");
    fireEvent.click(screen.getByRole("button", { name: "Download card file" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Download now" }),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/already downloaded once/);
    await waitFor(() => expect(api.listRewardQrBatches).toHaveBeenCalledTimes(2));
  });

  it("saves a note and gives the batch more time", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");

    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    const rows = screen.getByTestId("qr-batch-row");
    fireEvent.change(within(rows).getByLabelText("Where it's going"), {
      target: { value: "Harmon warehouse, pallet 3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() =>
      expect(api.updateRewardQrBatchNote).toHaveBeenCalledWith(7, "Harmon warehouse, pallet 3"),
    );
    expect(await screen.findByText("Harmon warehouse, pallet 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "More time" }));
    const day = screen.getByLabelText("New last day to claim (Guam)") as HTMLInputElement;
    expect(day.min).toBe("2027-03-01");
    expect(day.max).toBe("2028-12-09");
    fireEvent.change(day, { target: { value: "2027-06-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save last day" }));
    await waitFor(() => expect(api.extendRewardQrBatch).toHaveBeenCalledWith(7, "2027-06-01"));
  });

  it.each(["failed", "deleted"] as const)(
    "offers no more time on a batch whose card file was %s (nobody has its cards)",
    async (printStatus) => {
      const api = makeApi({
        listRewardQrBatches: vi.fn().mockResolvedValue({
          ...listResponse,
          reward_qr_batches: [{ ...batch, print_status: printStatus }],
        }),
      });
      render(<RewardQrBatchesView api={api} />);
      await screen.findByTestId("qr-batch-pace");
      expect(screen.getByRole("button", { name: "Void" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "More time" })).toBeNull();
    },
  );

  it("checks again while a card file is being made", async () => {
    vi.useFakeTimers();
    try {
      const queued = {
        ...listResponse,
        reward_qr_batches: [{ ...batch, print_status: "queued" as const }],
      };
      const listRewardQrBatches = vi
        .fn()
        .mockResolvedValueOnce(queued)
        .mockResolvedValueOnce(listResponse);
      render(<RewardQrBatchesView api={makeApi({ listRewardQrBatches })} />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByTestId("qr-batch-file").textContent).toMatch(/Making the card file/);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
      });
      expect(listRewardQrBatches).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("qr-batch-file").textContent).toMatch(/ready/);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(listRewardQrBatches).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows view-only staff the list without the form or any action", async () => {
    render(
      <RewardQrBatchesView
        api={makeApi({
          listRewardQrBatches: vi.fn().mockResolvedValue({ ...listResponse, can_manage: false }),
        })}
      />,
    );
    await screen.findByTestId("qr-batch-pace");
    expect(screen.queryByRole("form", { name: "Make a batch of QR cards" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download card file" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("voids only after a confirm step", async () => {
    const api = makeApi();
    render(<RewardQrBatchesView api={api} />);
    await screen.findByTestId("qr-batch-pace");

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
    await screen.findByTestId("qr-batch-pace");

    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    fireEvent.click(screen.getByRole("button", { name: /Void unclaimed cards/ }));
    await waitFor(() => expect(listRewardQrBatches).toHaveBeenCalledTimes(3));
    expect(await screen.findByText("Void")).toBeTruthy();

    resolveStale(listResponse); // the older Refresh answers last, still "active"
    await act(async () => {
      await stale;
    });
    expect(screen.getByText("Void")).toBeTruthy();
    expect(screen.queryByText("Active")).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("computes Guam dates across the UTC day line", () => {
    // 2026-12-09 15:00 UTC is already 2026-12-10 in Guam (UTC+10).
    expect(guamDatePlus(0, new Date("2026-12-09T15:00:00Z"))).toBe("2026-12-10");
    expect(guamDatePlus(30, new Date("2026-12-09T15:00:00Z"))).toBe("2027-01-09");
  });
});
