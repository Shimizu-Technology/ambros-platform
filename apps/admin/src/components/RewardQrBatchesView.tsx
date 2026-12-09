import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Ban, QrCode, RefreshCw } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { guamDatePlus } from "../lib/guamDate";
import type {
  AdminRewardQrBatch,
  AdminRewardQrBatchCreateResponse,
  AdminRewardQrBatchesResponse,
} from "../types/admin";

interface RewardQrBatchesViewProps {
  api: AdminApiClient;
}

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base sm:text-sm text-neutral-950";

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

/** Hands the one-time PDF to the browser. Nothing keeps a copy afterwards. */
function downloadPdf(pdf: AdminRewardQrBatchCreateResponse["pdf"]) {
  const blob = base64ToBlob(pdf.base64, pdf.content_type);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = pdf.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const STATUS_STYLES: Record<AdminRewardQrBatch["status"], string> = {
  active: "bg-emerald-50 text-emerald-800",
  expired: "bg-neutral-100 text-neutral-700",
  void: "bg-red-50 text-red-800",
};

interface FormState {
  brandId: string;
  label: string;
  points: string;
  count: string;
  expiresOn: string;
}

export function RewardQrBatchesView({ api }: RewardQrBatchesViewProps) {
  const [data, setData] = useState<AdminRewardQrBatchesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => ({
    brandId: "",
    label: "",
    points: "10",
    count: "3",
    expiresOn: guamDatePlus(90),
  }));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastCreatedRef, setLastCreatedRef] = useState<string | null>(null);
  const [voidingId, setVoidingId] = useState<number | null>(null);
  const [confirmVoidId, setConfirmVoidId] = useState<number | null>(null);

  // Only the newest list request may update the view: an older Refresh that resolves after a
  // void-triggered reload must not put a voided batch back to "active".
  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    const requestId = ++latestLoad.current;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await api.listRewardQrBatches();
      if (requestId === latestLoad.current) setData(response);
    } catch (err) {
      if (requestId === latestLoad.current) {
        setLoadError(err instanceof AdminApiError ? err.message : "Unable to load QR batches.");
      }
    } finally {
      if (requestId === latestLoad.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const limits = data?.limits ?? {
    codes_count: { min: 3, max: 5 },
    points_value: { min: 1, max: 1000 },
  };
  const countOptions = useMemo(() => {
    const options: number[] = [];
    for (let n = limits.codes_count.min; n <= limits.codes_count.max; n += 1) options.push(n);
    return options;
  }, [limits.codes_count.min, limits.codes_count.max]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    if (!form.brandId) {
      setFormError("Choose a brand.");
      return;
    }
    setSaving(true);
    try {
      const created = await api.createRewardQrBatch({
        brand_id: Number(form.brandId),
        label: form.label.trim(),
        points_value: Number(form.points),
        codes_count: Number(form.count),
        expires_on: form.expiresOn,
      });
      downloadPdf(created.pdf);
      // The PDF (and the codes in it) is not kept: only the batch reference is remembered.
      setLastCreatedRef(created.reward_qr_batch.public_reference);
      setForm((prev) => ({ ...prev, label: "" }));
      void load();
    } catch (err) {
      setFormError(err instanceof AdminApiError ? err.message : "Unable to create the batch.");
    } finally {
      setSaving(false);
    }
  }

  async function handleVoid(batch: AdminRewardQrBatch) {
    setVoidingId(batch.id);
    try {
      await api.voidRewardQrBatch(batch.id);
      setConfirmVoidId(null);
      await load();
    } catch (err) {
      setLoadError(err instanceof AdminApiError ? err.message : "Unable to void the batch.");
    } finally {
      setVoidingId(null);
    }
  }

  return (
    <section className="space-y-6" data-testid="reward-qr-batches-view">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-neutral-950">Current Guam QR batches</h2>
          <p className="max-w-2xl text-sm text-neutral-600">
            Print a sheet of Rewards cards for one brand. Each card can be claimed once. The PDF
            downloads when you create the batch and can't be downloaded again later, so save or
            print it right away. Tobacco brands can't be used.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
      </header>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        aria-label="Create a QR batch"
        className="space-y-4 rounded-xl border p-5"
        style={{ backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Brand</span>
            <select
              required
              value={form.brandId}
              onChange={(e) => setForm((p) => ({ ...p, brandId: e.target.value }))}
              className={INPUT}
            >
              <option value="">Choose a brand…</option>
              {(data?.eligible_brands ?? []).map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Label</span>
            <input
              required
              maxLength={120}
              placeholder="e.g. 12-pack demo, December"
              value={form.label}
              onChange={(e) => setForm((p) => ({ ...p, label: e.target.value }))}
              className={INPUT}
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Points per card</span>
            <input
              required
              type="number"
              inputMode="numeric"
              min={limits.points_value.min}
              max={limits.points_value.max}
              value={form.points}
              onChange={(e) => setForm((p) => ({ ...p, points: e.target.value }))}
              className={`${INPUT} tabular-nums`}
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Cards on the sheet</span>
            <select
              value={form.count}
              onChange={(e) => setForm((p) => ({ ...p, count: e.target.value }))}
              className={INPUT}
            >
              {countOptions.map((n) => (
                <option key={n} value={n}>
                  {n} cards
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Last day to claim (Guam)</span>
            <input
              required
              type="date"
              min={guamDatePlus(0)}
              max={guamDatePlus(729)}
              value={form.expiresOn}
              onChange={(e) => setForm((p) => ({ ...p, expiresOn: e.target.value }))}
              className={INPUT}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
          <div className="min-w-0 flex-1" aria-live="polite">
            {formError ? (
              <p
                role="alert"
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                {formError}
              </p>
            ) : lastCreatedRef ? (
              <p className="text-sm text-neutral-700" data-testid="qr-batch-created">
                Created {lastCreatedRef}. The card PDF downloaded; print or save it now.
              </p>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white active:scale-[0.97] disabled:opacity-60"
            style={{ backgroundColor: "var(--ambros-crimson)" }}
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            {saving ? "Creating…" : "Create batch and download PDF"}
          </button>
        </div>
      </form>

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {loadError}
        </div>
      )}

      <div
        className="overflow-hidden rounded-xl border"
        style={{ backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" }}
      >
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading QR batches…</p>
        ) : !data || data.reward_qr_batches.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-600">
            No QR batches yet. Create one above to print a sheet of cards.
          </p>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {data.reward_qr_batches.map((batch) => (
              <li
                key={batch.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                data-testid="qr-batch-row"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-semibold text-neutral-950">
                    {batch.label}{" "}
                    <span className="font-normal text-neutral-500">· {batch.brand.name}</span>
                  </p>
                  <p className="text-xs text-neutral-600 tabular-nums">
                    {batch.public_reference} · {batch.points_value} pts per card ·{" "}
                    {batch.claimed_count} of {batch.codes_count} claimed · last day{" "}
                    {batch.expires_on}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${STATUS_STYLES[batch.status]}`}
                  >
                    {batch.status}
                  </span>
                  {batch.status !== "void" &&
                    (confirmVoidId === batch.id ? (
                      <>
                        <button
                          type="button"
                          disabled={voidingId === batch.id}
                          onClick={() => void handleVoid(batch)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          {voidingId === batch.id ? "Voiding…" : "Void unclaimed cards"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmVoidId(null)}
                          className="inline-flex min-h-10 items-center rounded-lg border border-neutral-300 px-3 py-2 text-xs font-semibold text-neutral-800"
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmVoidId(batch.id)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-2 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                      >
                        Void
                      </button>
                    ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
