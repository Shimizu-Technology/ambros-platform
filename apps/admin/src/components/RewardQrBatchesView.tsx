import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Ban,
  CalendarPlus,
  Download,
  FileText,
  QrCode,
  RefreshCw,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { guamDatePlus } from "../lib/guamDate";
import type {
  AdminRewardQrBatch,
  AdminRewardQrBatchesResponse,
  AdminRewardQrPrintFormat,
  AdminRewardQrProofResponse,
} from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  OptionList,
  SegmentedControl,
  Select,
  TextArea,
  TextInput,
} from "../ui";

interface RewardQrBatchesViewProps {
  api: AdminApiClient;
}

const GUAM = "Pacific/Guam";
// While a batch's card file is being made, the list checks again this often.
const QUEUED_POLL_MS = 4_000;

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

/** Hands a file to the browser by clicking a temporary link. */
function clickDownload(href: string, filename: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** The sample card PDF. Nothing keeps a copy afterwards. */
function downloadProof(pdf: AdminRewardQrProofResponse["pdf"]) {
  const url = URL.createObjectURL(base64ToBlob(pdf.base64, pdf.content_type));
  clickDownload(url, pdf.filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const count = (n: number) => n.toLocaleString("en-US");

function guamDay(iso: string | null): string {
  if (!iso) return "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "UTC" : GUAM,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function guamTime(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

const STATUS_BADGE: Record<
  AdminRewardQrBatch["status"],
  { tone: "success" | "neutral" | "danger"; label: string }
> = {
  active: { tone: "success", label: "Active" },
  expired: { tone: "neutral", label: "Expired" },
  void: { tone: "danger", label: "Void" },
};

const FORMAT_WORDS: Record<AdminRewardQrPrintFormat, string> = {
  pdf: "PDF",
  csv: "print shop CSV",
};

const FORMAT_OPTIONS = [
  { value: "pdf" as const, label: "PDF" },
  { value: "csv" as const, label: "Print shop CSV" },
];

/** What happened to the batch's one-time card file, in plain words. */
function fileWords(batch: AdminRewardQrBatch): string {
  const kind = FORMAT_WORDS[batch.print_format];
  switch (batch.print_status) {
    case "queued":
      return `Making the card file (${kind}). This takes about a minute for every 5,000 cards.`;
    case "ready":
      return `Card file (${kind}) is ready. Download it once before ${guamTime(batch.print_file_expires_at)}.`;
    case "downloaded":
      return batch.print_downloaded_at
        ? `Card file downloaded ${guamTime(batch.print_downloaded_at)}${batch.print_downloaded_by ? ` by ${batch.print_downloaded_by}` : ""}.`
        : "Card file downloaded when the batch was made.";
    case "deleted":
      return "Nobody downloaded the card file within 24 hours, so it was deleted. Void this batch and make a new one.";
    case "failed":
      return "The card file couldn't be made, so this batch has no cards. Void it and make a new one.";
  }
}

interface FormState {
  brandId: string;
  label: string;
  note: string;
  points: string;
  count: string;
  expiresOn: string;
  format: AdminRewardQrPrintFormat;
}

const errorText = (err: unknown, fallback: string) =>
  err instanceof AdminApiError ? err.message : fallback;

export function RewardQrBatchesView({ api }: RewardQrBatchesViewProps) {
  const [data, setData] = useState<AdminRewardQrBatchesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => ({
    brandId: "",
    label: "",
    note: "",
    points: "10",
    count: "100",
    expiresOn: guamDatePlus(90),
    format: "pdf",
  }));
  const [saving, setSaving] = useState(false);
  const [proofing, setProofing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastCreatedRef, setLastCreatedRef] = useState<string | null>(null);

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
        setLoadError(errorText(err, "Unable to load QR card batches."));
      }
    } finally {
      if (requestId === latestLoad.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // A card file is made in the background: check again until none is still being made.
  const making = data?.reward_qr_batches.some(
    (batch) => batch.print_status === "queued" && batch.status !== "void",
  );
  useEffect(() => {
    if (!making) return;
    const timer = window.setTimeout(() => void load(), QUEUED_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [making, data, load]);

  const replaceBatch = useCallback((next: AdminRewardQrBatch) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            reward_qr_batches: prev.reward_qr_batches.map((b) => (b.id === next.id ? next : b)),
          }
        : prev,
    );
  }, []);

  // Nothing to change until the list says this person may: view-only staff never see the form flash.
  const canManage = data ? data.can_manage !== false : false;
  const limits = data?.limits ?? {
    codes_count: { min: 1, max: 5000 },
    points_value: { min: 1, max: 1000 },
  };
  const pdfMax = limits.pdf_codes_count?.max ?? 1000;
  // A printable PDF stops at pdfMax cards; a file for a print shop goes to the full limit.
  const cardsMax =
    form.format === "pdf" ? Math.min(pdfMax, limits.codes_count.max) : limits.codes_count.max;
  const cardsHelp = `Up to ${count(pdfMax)} cards as a printable PDF, or up to ${count(limits.codes_count.max)} as a file for a print shop.`;
  const noteMax = limits.note?.max ?? 500;

  function checkForm(): string | null {
    if (!form.brandId) return "Choose a brand.";
    const cards = Number(form.count);
    if (!Number.isInteger(cards) || cards < limits.codes_count.min || cards > cardsMax) {
      return cardsHelp;
    }
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    const problem = checkForm();
    if (problem) {
      setFormError(problem);
      return;
    }
    setSaving(true);
    try {
      const created = await api.createRewardQrBatch({
        brand_id: Number(form.brandId),
        label: form.label.trim(),
        note: form.note.trim(),
        points_value: Number(form.points),
        codes_count: Number(form.count),
        print_format: form.format,
        expires_on: form.expiresOn,
      });
      setLastCreatedRef(created.reward_qr_batch.public_reference);
      setForm((prev) => ({ ...prev, label: "", note: "" }));
      void load();
    } catch (err) {
      setFormError(errorText(err, "Unable to make the batch."));
    } finally {
      setSaving(false);
    }
  }

  async function handleProof() {
    if (proofing) return;
    setFormError(null);
    if (!form.brandId) {
      setFormError("Choose a brand.");
      return;
    }
    setProofing(true);
    try {
      const proof = await api.proofRewardQrCard({
        brand_id: Number(form.brandId),
        points_value: Number(form.points),
        expires_on: form.expiresOn,
      });
      downloadProof(proof.pdf);
    } catch (err) {
      setFormError(errorText(err, "Unable to make the sample card."));
    } finally {
      setProofing(false);
    }
  }

  return (
    <section className="space-y-6" data-testid="reward-qr-batches-view">
      <ScreenHeader
        section="rewards_qr"
        note="Each card can be claimed once. A batch's card file is ready about a minute after you make it. It downloads once and is then deleted, and a file nobody downloads is deleted after 24 hours. Tobacco brands can't be used."
        actions={
          <Button
            icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            onClick={() => void load()}
          >
            Refresh
          </Button>
        }
      />

      {canManage && (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          aria-label="Make a batch of QR cards"
          className="space-y-4 rounded-xl border p-4 sm:p-5"
          style={{ backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Brand">
              <Select
                required
                value={form.brandId}
                onChange={(e) => setForm((p) => ({ ...p, brandId: e.target.value }))}
              >
                <option value="">Choose a brand…</option>
                <OptionList
                  items={data?.eligible_brands ?? []}
                  getId={(brand) => brand.id}
                  getText={(brand) => brand.name}
                />
              </Select>
            </Field>
            <Field label="Name">
              <TextInput
                required
                maxLength={120}
                placeholder="e.g. Island Lager 12-pack, January"
                value={form.label}
                onChange={(e) => setForm((p) => ({ ...p, label: e.target.value }))}
              />
            </Field>
            <Field label="Points per card">
              <TextInput
                required
                type="number"
                inputMode="numeric"
                min={limits.points_value.min}
                max={limits.points_value.max}
                value={form.points}
                onChange={(e) => setForm((p) => ({ ...p, points: e.target.value }))}
                className="tabular-nums"
              />
            </Field>
            <Field label="Number of cards" help={cardsHelp}>
              <TextInput
                required
                type="number"
                inputMode="numeric"
                min={limits.codes_count.min}
                max={cardsMax}
                value={form.count}
                onChange={(e) => setForm((p) => ({ ...p, count: e.target.value }))}
                className="tabular-nums"
              />
            </Field>
            <Field label="Last day to claim (Guam)">
              <TextInput
                required
                type="date"
                min={guamDatePlus(0)}
                max={guamDatePlus(729)}
                value={form.expiresOn}
                onChange={(e) => setForm((p) => ({ ...p, expiresOn: e.target.value }))}
              />
            </Field>
            <Field
              label="Where it's going (optional)"
              help="For example: Harmon warehouse, pallet 3."
            >
              <TextArea
                rows={2}
                maxLength={noteMax}
                value={form.note}
                onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))}
              />
            </Field>
          </div>

          <div className="space-y-1.5">
            <SegmentedControl
              label="Card file"
              name="qr-print-format"
              options={FORMAT_OPTIONS}
              value={form.format}
              onChange={(format) => setForm((p) => ({ ...p, format }))}
            />
            <p className="text-sm text-neutral-600">
              {form.format === "pdf"
                ? "A PDF to print here, with 5 cut-out cards on each page."
                : "One row per card with its QR link and typed code, for a print shop to print from."}
            </p>
          </div>

          <div className="flex flex-col gap-3 border-t border-neutral-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1" aria-live="polite">
              {formError ? (
                <p
                  role="alert"
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-900"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {formError}
                </p>
              ) : lastCreatedRef ? (
                <p className="text-sm text-neutral-700" data-testid="qr-batch-created">
                  Made {lastCreatedRef}. Its card file is being made; download it below when it's
                  ready.
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                icon={<FileText className="h-4 w-4" aria-hidden="true" />}
                loading={proofing}
                loadingLabel="Making sample…"
                onClick={() => void handleProof()}
                fullWidthOnMobile
              >
                Print a sample card
              </Button>
              <Button
                type="submit"
                variant="primary"
                icon={<QrCode className="h-4 w-4" aria-hidden="true" />}
                loading={saving}
                loadingLabel="Making…"
                fullWidthOnMobile
              >
                Make batch
              </Button>
            </div>
          </div>
        </form>
      )}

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
          <p className="p-8 text-center text-sm text-neutral-600">Loading QR card batches…</p>
        ) : !data || data.reward_qr_batches.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-600">
            No batches yet. Make one above to print QR cards.
          </p>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {data.reward_qr_batches.map((batch) => (
              <BatchRow
                key={batch.id}
                api={api}
                batch={batch}
                canManage={canManage}
                noteMax={noteMax}
                onChanged={replaceBatch}
                onReload={load}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

interface BatchRowProps {
  api: AdminApiClient;
  batch: AdminRewardQrBatch;
  canManage: boolean;
  noteMax: number;
  onChanged: (batch: AdminRewardQrBatch) => void;
  onReload: () => Promise<void>;
}

type Editing = "note" | "last_day" | null;

function BatchRow({ api, batch, canManage, noteMax, onChanged, onReload }: BatchRowProps) {
  const [editing, setEditing] = useState<Editing>(null);
  const [noteDraft, setNoteDraft] = useState(batch.note ?? "");
  const [dayDraft, setDayDraft] = useState(batch.expires_on);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"download" | "void" | null>(null);
  const [downloadedNow, setDownloadedNow] = useState(false);
  const badge = STATUS_BADGE[batch.status];
  const isVoid = batch.status === "void";
  // Nobody has the cards of a batch whose file failed or was deleted unused, so more time can't
  // help (the API refuses it too).
  const noCards = batch.print_status === "failed" || batch.print_status === "deleted";

  function startEditing(what: Editing) {
    setError(null);
    setNoteDraft(batch.note ?? "");
    setDayDraft(batch.expires_on);
    setEditing(what);
  }

  async function run(
    action: () => Promise<{ reward_qr_batch: AdminRewardQrBatch }>,
    fallback: string,
  ) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      onChanged(result.reward_qr_batch);
      setEditing(null);
      return true;
    } catch (err) {
      setError(errorText(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload() {
    setBusy(true);
    setError(null);
    try {
      const link = await api.downloadRewardQrBatchFile(batch.id);
      clickDownload(link.download_url, link.filename);
      onChanged(link.reward_qr_batch);
      setDownloadedNow(true);
      setConfirm(null);
    } catch (err) {
      setError(errorText(err, "Unable to download the card file."));
      setConfirm(null);
      void onReload();
    } finally {
      setBusy(false);
    }
  }

  async function handleVoid() {
    const ok = await run(() => api.voidRewardQrBatch(batch.id), "Unable to void the batch.");
    setConfirm(null);
    if (ok) void onReload();
  }

  const claimedLine = [
    `${count(batch.claimed_count)} of ${count(batch.codes_count)} claimed`,
    `${count(batch.points_issued)} points given`,
    `${count(batch.claims_last_7_days)} in the last 7 days`,
    batch.last_claimed_at ? `last claim ${guamDay(batch.last_claimed_at)}` : "no claims yet",
  ].join(" · ");

  return (
    <li className="space-y-3 px-4 py-4 sm:px-5" data-testid="qr-batch-row">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="break-words text-sm font-semibold text-neutral-950">
            {batch.label} <span className="font-normal text-neutral-600">· {batch.brand.name}</span>
          </p>
          <p className="text-sm text-neutral-600 tabular-nums">
            {batch.public_reference} · {count(batch.points_value)} points per card · last day{" "}
            {guamDay(batch.expires_on)}
          </p>
          <p className="text-sm text-neutral-700 tabular-nums" data-testid="qr-batch-pace">
            {claimedLine}
          </p>
          {batch.note && (
            <p className="break-words text-sm text-neutral-700">
              <span className="font-semibold">Note:</span> {batch.note}
            </p>
          )}
        </div>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>

      {!isVoid && (
        <p className="text-sm text-neutral-800" data-testid="qr-batch-file">
          {downloadedNow
            ? "Your card file is downloading. Save it somewhere safe now: it can't be downloaded again."
            : fileWords(batch)}
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}

      {canManage && editing === "note" && (
        <div className="space-y-2">
          <Field label="Where it's going">
            <TextArea
              rows={2}
              maxLength={noteMax}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              loading={busy}
              loadingLabel="Saving…"
              onClick={() =>
                void run(
                  () => api.updateRewardQrBatchNote(batch.id, noteDraft.trim()),
                  "Unable to save the note.",
                )
              }
            >
              Save note
            </Button>
            <Button variant="quiet" onClick={() => setEditing(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {canManage && editing === "last_day" && (
        <div className="space-y-2">
          <Field
            label="New last day to claim (Guam)"
            help={`Later than ${guamDay(batch.expires_on)}, and no later than ${guamDay(batch.latest_expires_on)}. Printed cards still show the old date.`}
          >
            <TextInput
              type="date"
              min={batch.expires_on}
              max={batch.latest_expires_on}
              value={dayDraft}
              onChange={(e) => setDayDraft(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              loading={busy}
              loadingLabel="Saving…"
              onClick={() =>
                void run(
                  () => api.extendRewardQrBatch(batch.id, dayDraft),
                  "Unable to change the last day.",
                )
              }
            >
              Save last day
            </Button>
            <Button variant="quiet" onClick={() => setEditing(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {canManage && editing === null && (
        <div className="flex flex-wrap gap-2">
          {!isVoid && batch.print_status === "ready" && !downloadedNow && (
            <Button
              variant="primary"
              icon={<Download className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setConfirm("download")}
            >
              Download card file
            </Button>
          )}
          <Button onClick={() => startEditing("note")}>
            {batch.note ? "Edit note" : "Add note"}
          </Button>
          {!isVoid && !noCards && (
            <Button
              icon={<CalendarPlus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => startEditing("last_day")}
            >
              More time
            </Button>
          )}
          {!isVoid && (
            <Button
              variant="quiet"
              icon={<Ban className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setConfirm("void")}
            >
              Void
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirm === "download"}
        title={`Download the card file for ${batch.public_reference}?`}
        message={`It downloads once (${FORMAT_WORDS[batch.print_format]}, ${count(batch.codes_count)} cards). Then it's deleted and the codes can't be printed again, so save it somewhere safe right away.`}
        confirmLabel="Download now"
        tone="primary"
        busy={busy}
        busyLabel="Downloading…"
        onConfirm={() => void handleDownload()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "void"}
        title={`Void ${batch.public_reference}?`}
        message="Cards nobody has claimed stop working. Points already claimed stay. This can't be undone."
        confirmLabel="Void unclaimed cards"
        busy={busy}
        busyLabel="Voiding…"
        onConfirm={() => void handleVoid()}
        onCancel={() => setConfirm(null)}
      />
    </li>
  );
}
