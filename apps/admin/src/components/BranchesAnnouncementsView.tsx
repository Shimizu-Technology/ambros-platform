import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building2, Clock, Megaphone, Plus, Save, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminAnnouncement, AdminBranch, AdminMeResponse, HoursRow } from "../types/admin";

interface BranchesAnnouncementsViewProps {
  api: AdminApiClient;
  me: AdminMeResponse;
}

const IANA_TIMEZONE_OPTIONS = ["Pacific/Guam", "Pacific/Palau", "Pacific/Pago_Pago"] as const;

function toDateTimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeLocalValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toISOString();
}

function statusBadgeClasses(status: AdminAnnouncement["status"]): string {
  switch (status) {
    case "live":
      return "bg-emerald-100 text-emerald-900 border-emerald-200";
    case "scheduled":
      return "bg-sky-100 text-sky-900 border-sky-200";
    case "expired":
      return "bg-neutral-200 text-neutral-700 border-neutral-300";
    default:
      return "bg-amber-100 text-amber-900 border-amber-200";
  }
}

export function BranchesAnnouncementsView({ api, me }: BranchesAnnouncementsViewProps) {
  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [canManageGlobal, setCanManageGlobal] = useState<boolean>(false);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Branch editor state
  const [branchName, setBranchName] = useState("");
  const [branchTimezone, setBranchTimezone] = useState("Pacific/Guam");
  const [branchAddress, setBranchAddress] = useState("");
  const [branchMapUrl, setBranchMapUrl] = useState("");
  const [branchPhone, setBranchPhone] = useState("");
  const [branchEmail, setBranchEmail] = useState("");
  const [branchDescription, setBranchDescription] = useState("");
  const [branchExternalUrl, setBranchExternalUrl] = useState("");
  const [branchExternalLabel, setBranchExternalLabel] = useState("");
  const [warehouseRows, setWarehouseRows] = useState<HoursRow[]>([]);
  const [officeRows, setOfficeRows] = useState<HoursRow[]>([]);
  const [savingBranch, setSavingBranch] = useState(false);
  const [branchFeedback, setBranchFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  // Announcement form state
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<number | null>(null);
  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annCtaLabel, setAnnCtaLabel] = useState("");
  const [annCtaUrl, setAnnCtaUrl] = useState("");
  const [annBranchId, setAnnBranchId] = useState<string>("");
  const [annTimezone, setAnnTimezone] = useState("Pacific/Guam");
  const [annStartsAt, setAnnStartsAt] = useState(() =>
    toDateTimeLocalValue(new Date().toISOString()),
  );
  const [annEndsAt, setAnnEndsAt] = useState("");
  const [annActive, setAnnActive] = useState(true);
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);
  const [announcementFeedback, setAnnouncementFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const hydrateBranchForm = useCallback((branch: AdminBranch) => {
    setBranchName(branch.name);
    setBranchTimezone(branch.timezone);
    setBranchAddress(branch.address ?? "");
    setBranchMapUrl(branch.map_url ?? "");
    setBranchPhone(branch.phone ?? "");
    setBranchEmail(branch.contact_email ?? "");
    setBranchDescription(branch.description ?? "");
    setBranchExternalUrl(branch.external_consumer_url ?? "");
    setBranchExternalLabel(branch.external_consumer_label ?? "");
    setWarehouseRows(
      Array.isArray(branch.hours_json?.warehouse) ? branch.hours_json.warehouse : [],
    );
    setOfficeRows(Array.isArray(branch.hours_json?.office) ? branch.hours_json.office : []);
    setBranchFeedback(null);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [branchesRes, announcementsRes] = await Promise.all([
        api.listBranches(),
        api.listAnnouncements(),
      ]);

      setBranches(branchesRes.branches);
      setAnnouncements(announcementsRes.announcements);
      setCanManageGlobal(announcementsRes.can_manage_global);

      const initialBranch = branchesRes.branches[0] ?? null;
      if (initialBranch) {
        setSelectedBranchId((prev) => {
          const existing = branchesRes.branches.find((b) => b.id === prev);
          const target = existing ?? initialBranch;
          hydrateBranchForm(target);
          return target.id;
        });

        if (!announcementsRes.can_manage_global) {
          setAnnBranchId(String(initialBranch.id));
          setAnnTimezone(initialBranch.timezone);
        }
      }
    } catch (err) {
      setLoadError(
        err instanceof AdminApiError
          ? err.message
          : "Unable to load Oceania branches and announcements right now.",
      );
    } finally {
      setLoading(false);
    }
  }, [api, hydrateBranchForm]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedBranch = branches.find((b) => b.id === selectedBranchId) ?? null;
  const isBranchManagerOnly = !canManageGlobal;

  function handleSelectBranch(branch: AdminBranch) {
    setSelectedBranchId(branch.id);
    hydrateBranchForm(branch);
  }

  function updateHoursRow(
    kind: "warehouse" | "office",
    index: number,
    field: "days" | "hours",
    value: string,
  ) {
    const setter = kind === "warehouse" ? setWarehouseRows : setOfficeRows;
    setter((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  function addHoursRow(kind: "warehouse" | "office") {
    const setter = kind === "warehouse" ? setWarehouseRows : setOfficeRows;
    setter((rows) => [...rows, { days: "", hours: "" }]);
  }

  function removeHoursRow(kind: "warehouse" | "office", index: number) {
    const setter = kind === "warehouse" ? setWarehouseRows : setOfficeRows;
    setter((rows) => rows.filter((_, i) => i !== index));
  }

  async function handleSaveBranch(event: FormEvent) {
    event.preventDefault();
    if (!selectedBranch) return;

    setSavingBranch(true);
    setBranchFeedback(null);

    try {
      const cleanedWarehouse = warehouseRows
        .map((r) => ({ days: r.days.trim(), hours: r.hours.trim() }))
        .filter((r) => r.days.length > 0 || r.hours.length > 0);
      const cleanedOffice = officeRows
        .map((r) => ({ days: r.days.trim(), hours: r.hours.trim() }))
        .filter((r) => r.days.length > 0 || r.hours.length > 0);

      const { branch: updated } = await api.updateBranch(selectedBranch.id, {
        name: branchName.trim(),
        timezone: branchTimezone.trim(),
        address: branchAddress.trim() || null,
        map_url: branchMapUrl.trim() || null,
        phone: branchPhone.trim() || null,
        contact_email: branchEmail.trim() || null,
        description: branchDescription.trim() || null,
        external_consumer_url: branchExternalUrl.trim() || null,
        external_consumer_label: branchExternalLabel.trim() || null,
        hours_json: {
          warehouse: cleanedWarehouse,
          office: cleanedOffice,
        },
      });

      setBranches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      hydrateBranchForm(updated);
      setBranchFeedback({
        kind: "success",
        message: `${updated.name} saved and recorded in the audit log.`,
      });
    } catch (err) {
      setBranchFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Failed to save branch profile.",
      });
    } finally {
      setSavingBranch(false);
    }
  }

  function resetAnnouncementForm() {
    setEditingAnnouncementId(null);
    setAnnTitle("");
    setAnnBody("");
    setAnnCtaLabel("");
    setAnnCtaUrl("");
    setAnnBranchId(isBranchManagerOnly && branches[0] ? String(branches[0].id) : "");
    setAnnTimezone(selectedBranch?.timezone ?? "Pacific/Guam");
    setAnnStartsAt(toDateTimeLocalValue(new Date().toISOString()));
    setAnnEndsAt("");
    setAnnActive(true);
  }

  function handleEditAnnouncement(item: AdminAnnouncement) {
    setEditingAnnouncementId(item.id);
    setAnnTitle(item.title);
    setAnnBody(item.body);
    setAnnCtaLabel(item.cta_label ?? "");
    setAnnCtaUrl(item.cta_url ?? "");
    setAnnBranchId(item.branch_id ? String(item.branch_id) : "");
    setAnnTimezone(item.timezone);
    setAnnStartsAt(toDateTimeLocalValue(item.starts_at));
    setAnnEndsAt(toDateTimeLocalValue(item.ends_at));
    setAnnActive(item.active);
    setAnnouncementFeedback(null);
  }

  async function handleSaveAnnouncement(event: FormEvent) {
    event.preventDefault();
    setSavingAnnouncement(true);
    setAnnouncementFeedback(null);

    const assignedBranchId = branches[0]?.id ?? null;
    const resolvedBranchId = isBranchManagerOnly
      ? assignedBranchId
      : annBranchId
        ? Number(annBranchId)
        : null;

    const startsIso = fromDateTimeLocalValue(annStartsAt) ?? new Date().toISOString();
    const endsIso = fromDateTimeLocalValue(annEndsAt);

    const payload = {
      title: annTitle.trim(),
      body: annBody.trim(),
      cta_label: annCtaLabel.trim() || null,
      cta_url: annCtaUrl.trim() || null,
      branch_id: resolvedBranchId,
      timezone: annTimezone.trim() || "Pacific/Guam",
      starts_at: startsIso,
      ends_at: endsIso,
      active: annActive,
    };

    try {
      if (editingAnnouncementId) {
        const { announcement } = await api.updateAnnouncement(editingAnnouncementId, payload);
        setAnnouncements((prev) =>
          prev.map((item) => (item.id === announcement.id ? announcement : item)),
        );
        setAnnouncementFeedback({
          kind: "success",
          message: "Announcement updated and recorded in the audit log.",
        });
      } else {
        const { announcement } = await api.createAnnouncement(payload);
        setAnnouncements((prev) => [announcement, ...prev]);
        setAnnouncementFeedback({
          kind: "success",
          message: "Announcement published and recorded in the audit log.",
        });
      }
      resetAnnouncementForm();
    } catch (err) {
      setAnnouncementFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError ? err.message : "Unable to save announcement right now.",
      });
    } finally {
      setSavingAnnouncement(false);
    }
  }

  async function handleDeleteAnnouncement(id: number) {
    setAnnouncementFeedback(null);
    try {
      await api.deleteAnnouncement(id);
      setAnnouncements((prev) => prev.filter((item) => item.id !== id));
      if (editingAnnouncementId === id) {
        resetAnnouncementForm();
      }
      setAnnouncementFeedback({
        kind: "success",
        message: "Announcement removed and recorded in the audit log.",
      });
    } catch (err) {
      setAnnouncementFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError ? err.message : "Unable to delete announcement right now.",
      });
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
        Loading Oceania branches and announcements…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 space-y-3">
        <p className="text-sm font-medium text-red-900">{loadError}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex min-h-10 items-center rounded-lg bg-neutral-950 px-4 py-2 text-sm font-medium text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8" data-testid="branches-announcements-view">
      {/* Intro & Scope Banner */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">
            Branches &amp; Announcements
          </h2>
          <p className="text-sm text-neutral-600">
            Update Oceania island hub profiles, warehouse/office schedules, and live auto-expiring
            service banners.
          </p>
        </div>
        {isBranchManagerOnly && selectedBranch && (
          <span
            data-testid="branch-manager-scope-badge"
            className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800"
          >
            <Building2 className="h-3.5 w-3.5 text-[#E22526]" aria-hidden="true" />
            <span>Scoped to {selectedBranch.name}</span>
          </span>
        )}
      </div>

      {/* Section 1: Branch Profile & Hours Editor */}
      <section className="rounded-xl border border-neutral-200 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-[#E22526]" aria-hidden="true" />
            <h3 className="text-base font-bold text-neutral-950">Island Hub Profile &amp; Hours</h3>
          </div>

          {branches.length > 1 && (
            <div
              data-scroll-row
              role="tablist"
              aria-label="Select Oceania branch"
              className="flex max-w-full items-center gap-2 overflow-x-auto whitespace-nowrap pb-1"
            >
              {branches.map((branch) => {
                const active = branch.id === selectedBranchId;
                return (
                  <button
                    key={branch.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleSelectBranch(branch)}
                    className={`min-h-9 shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-neutral-950 text-white"
                        : "border border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100"
                    }`}
                  >
                    {branch.territory_code} · {branch.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {selectedBranch ? (
          <form onSubmit={(e) => void handleSaveBranch(e)} className="space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">Branch Display Name</span>
                <input
                  type="text"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">IANA Timezone</span>
                <select
                  value={branchTimezone}
                  onChange={(e) => setBranchTimezone(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
                >
                  {IANA_TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                  {!IANA_TIMEZONE_OPTIONS.includes(
                    branchTimezone as (typeof IANA_TIMEZONE_OPTIONS)[number],
                  ) && <option value={branchTimezone}>{branchTimezone}</option>}
                </select>
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">Street Address</span>
                <input
                  type="text"
                  value={branchAddress}
                  onChange={(e) => setBranchAddress(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">Map Link (HTTPS)</span>
                <input
                  type="url"
                  placeholder="https://maps.google.com/?q=..."
                  value={branchMapUrl}
                  onChange={(e) => setBranchMapUrl(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">Local Desk Phone</span>
                <input
                  type="text"
                  value={branchPhone}
                  onChange={(e) => setBranchPhone(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">Local Desk Email</span>
                <input
                  type="email"
                  value={branchEmail}
                  onChange={(e) => setBranchEmail(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">External Consumer URL (HTTPS)</span>
                <input
                  type="url"
                  placeholder="https://currentcnmi.com"
                  value={branchExternalUrl}
                  onChange={(e) => setBranchExternalUrl(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">External Consumer Button Label</span>
                <input
                  type="text"
                  placeholder="Visit Current CNMI"
                  value={branchExternalLabel}
                  onChange={(e) => setBranchExternalLabel(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-neutral-800">Hub Summary</span>
              <textarea
                rows={2}
                value={branchDescription}
                onChange={(e) => setBranchDescription(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            {/* Structured Hours Editors */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {(
                [
                  ["warehouse", "Warehouse Hours", warehouseRows],
                  ["office", "Office & Sales Hours", officeRows],
                ] as const
              ).map(([kind, label, rows]) => (
                <div
                  key={kind}
                  className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-neutral-800">
                      <Clock className="h-3.5 w-3.5 text-[#E22526]" aria-hidden="true" />
                      {label}
                    </span>
                    <button
                      type="button"
                      onClick={() => addHoursRow(kind)}
                      className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-100"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add Row
                    </button>
                  </div>

                  {rows.length === 0 ? (
                    <p className="text-xs text-neutral-500">No schedule rows configured yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {rows.map((row, index) => (
                        <div key={`${kind}-${index}`} className="flex items-center gap-2">
                          <input
                            type="text"
                            aria-label={`${label} days row ${index + 1}`}
                            placeholder="Mon – Fri"
                            value={row.days}
                            onChange={(e) => updateHoursRow(kind, index, "days", e.target.value)}
                            className="w-1/3 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-950"
                          />
                          <input
                            type="text"
                            aria-label={`${label} hours row ${index + 1}`}
                            placeholder="7:30 AM – 4:30 PM"
                            value={row.hours}
                            onChange={(e) => updateHoursRow(kind, index, "hours", e.target.value)}
                            className="flex-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-950"
                          />
                          <button
                            type="button"
                            onClick={() => removeHoursRow(kind, index)}
                            aria-label={`Remove ${label} row ${index + 1}`}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-300 bg-white text-neutral-600 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Reserved feedback slot so Save button never shifts (UI-07) */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-neutral-200 pt-4">
              <div className="min-h-[2.25rem] flex-1" aria-live="polite">
                {branchFeedback && (
                  <p
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      branchFeedback.kind === "success"
                        ? "bg-emerald-50 text-emerald-900"
                        : "bg-red-50 text-red-900"
                    }`}
                  >
                    {branchFeedback.message}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={savingBranch}
                className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg bg-[#E22526] px-4 py-2 text-sm font-semibold text-white hover:bg-[#c81e1f] disabled:opacity-60"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{savingBranch ? "Saving…" : "Save Branch Profile"}</span>
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-neutral-600">
            No Oceania branches are assigned to your staff profile ({me.staff_user.email}).
          </p>
        )}
      </section>

      {/* Section 2: Announcements CRUD */}
      <section className="rounded-xl border border-neutral-200 bg-white p-5 sm:p-6 space-y-6">
        <div className="flex items-center gap-2 border-b border-neutral-200 pb-4">
          <Megaphone className="h-5 w-5 text-[#E22526]" aria-hidden="true" />
          <h3 className="text-base font-bold text-neutral-950">
            Live &amp; Scheduled Announcements
          </h3>
        </div>

        {/* Create / Edit Announcement Form */}
        <form
          onSubmit={(e) => void handleSaveAnnouncement(e)}
          className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-neutral-950">
              {editingAnnouncementId ? "Edit Announcement" : "New Announcement"}
            </h4>
            {editingAnnouncementId && (
              <button
                type="button"
                onClick={resetAnnouncementForm}
                className="text-xs font-semibold text-neutral-600 underline hover:text-neutral-950"
              >
                Cancel edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-neutral-800">Announcement Title</span>
              <input
                type="text"
                required
                placeholder="Holiday Warehouse Hours"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            {canManageGlobal ? (
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-neutral-800">Announcement Scope</span>
                <select
                  value={annBranchId}
                  onChange={(e) => setAnnBranchId(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
                >
                  <option value="">Global (All Oceania)</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={String(branch.id)}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="space-y-1.5 text-sm">
                <span className="block font-medium text-neutral-800">Announcement Scope</span>
                <p
                  data-testid="locked-announcement-scope"
                  className="rounded-lg border border-neutral-300 bg-neutral-100 px-3 py-2 text-sm font-medium text-neutral-800"
                >
                  Assigned Island Only · {branches[0]?.name ?? "Unassigned"}
                </p>
              </div>
            )}

            <label className="block space-y-1.5 text-sm md:col-span-2">
              <span className="font-medium text-neutral-800">Announcement Message</span>
              <textarea
                rows={2}
                required
                placeholder="Harmon warehouse will close at 12:00 PM ChST on Friday."
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-neutral-800">Starts At</span>
              <input
                type="datetime-local"
                required
                value={annStartsAt}
                onChange={(e) => setAnnStartsAt(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-neutral-800">Ends At (Auto-Expires)</span>
              <input
                type="datetime-local"
                value={annEndsAt}
                onChange={(e) => setAnnEndsAt(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-neutral-800">Optional CTA Label</span>
              <input
                type="text"
                placeholder="View Island Hours"
                value={annCtaLabel}
                onChange={(e) => setAnnCtaLabel(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-neutral-800">
                Optional CTA URL (/path or https://)
              </span>
              <input
                type="text"
                placeholder="/oceania/guam-hq"
                value={annCtaUrl}
                onChange={(e) => setAnnCtaUrl(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
            <input
              type="checkbox"
              checked={annActive}
              onChange={(e) => setAnnActive(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300"
            />
            <span>Active (visible on public site while within schedule window)</span>
          </label>

          {/* Reserved feedback slot (UI-07) */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-neutral-200 pt-3">
            <div className="min-h-[2.25rem] flex-1" aria-live="polite">
              {announcementFeedback && (
                <p
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                    announcementFeedback.kind === "success"
                      ? "bg-emerald-50 text-emerald-900"
                      : "bg-red-50 text-red-900"
                  }`}
                >
                  {announcementFeedback.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={savingAnnouncement}
              className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-60"
            >
              <Megaphone className="h-4 w-4" aria-hidden="true" />
              <span>
                {savingAnnouncement
                  ? "Saving…"
                  : editingAnnouncementId
                    ? "Update Announcement"
                    : "Publish Announcement"}
              </span>
            </button>
          </div>
        </form>

        {/* Announcements List */}
        <div className="space-y-3">
          {announcements.length === 0 ? (
            <div className="rounded-lg border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-600">
              No announcements created yet. Use the form above to publish a holiday or warehouse
              service notice.
            </div>
          ) : (
            announcements.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-neutral-200 p-4 sm:flex-row sm:items-start"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${statusBadgeClasses(
                        item.status,
                      )}`}
                    >
                      {item.status}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] font-medium text-neutral-800">
                      {item.branch_name ?? "Global (All Oceania)"}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-neutral-950">{item.title}</p>
                  <p className="text-sm text-neutral-700">{item.body}</p>
                  <p className="text-xs text-neutral-500 tabular-nums">
                    Starts: {new Date(item.starts_at).toLocaleString()}
                    {item.ends_at
                      ? ` · Ends: ${new Date(item.ends_at).toLocaleString()}`
                      : " · No expiry"}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleEditAnnouncement(item)}
                    className="inline-flex min-h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteAnnouncement(item.id)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
