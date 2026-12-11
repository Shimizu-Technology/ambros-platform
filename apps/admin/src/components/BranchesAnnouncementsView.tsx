import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building2, Clock, Megaphone, Plus, Save, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canAny, canEverywhere, canForBranch } from "../lib/permissions";
import { formatIsoForTimeZoneInput, parseTimeZoneInputToIso } from "../lib/timezone";
import type {
  AdminAnnouncement,
  AdminBranch,
  AdminBranchUpdateInput,
  AdminMeResponse,
  BranchRef,
  HoursRow,
} from "../types/admin";
import { Button, TabRow } from "../ui";
import {
  announcementStatusLabel,
  ANNOUNCEMENT_TABS,
  announcementTab,
  openTab,
  plainWhen,
  readListParam,
  tabsWithCounts,
  writeListParam,
  type AnnouncementListTab,
} from "../lib/contentLists";
import { OpenOnSite } from "./OpenOnSite";
import { recordPages } from "../lib/siteLinks";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker } from "./PhotoPicker";
import { ScreenHeader } from "./ScreenHeader";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

interface BranchesAnnouncementsViewProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  mode?: "branches_and_announcements" | "announcements_only";
}

const ISLAND_TIMEZONE_OPTIONS = [
  "Pacific/Guam",
  "Pacific/Saipan",
  "Pacific/Palau",
  "Pacific/Pago_Pago",
] as const;

const ANNOUNCEMENT_TAB_EMPTY: Record<AnnouncementListTab, string> = {
  live: "Nothing is showing on the site right now.",
  scheduled: "No announcements are waiting to start.",
  ended: "No announcements have ended yet.",
  hidden: "No hidden announcements.",
};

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

function BranchesAnnouncementsViewBody({
  api,
  me,
  mode = "branches_and_announcements",
}: BranchesAnnouncementsViewProps) {
  const canManageBranches =
    mode !== "announcements_only" && me.permitted_sections.includes("branches");
  // HQ fields (name, timezone) need an all-scope `ambros.branches: manage` assignment.
  const canEditHqFields = canEverywhere(me, "ambros.branches", "manage");
  // The announcements panel and its loader need `ambros.announcements: view`; without it (or
  // if that request fails) the Branches screen still loads.
  const canViewAnnouncements = canAny(me, "ambros.announcements", "view");
  // Viewing isn't editing: the form and row actions need `manage` for the branch involved.
  const canManageAnnouncements = canAny(me, "ambros.announcements", "manage");

  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [branchOptions, setBranchOptions] = useState<BranchRef[]>([]);
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [canManageGlobal, setCanManageGlobal] = useState<boolean>(false);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [announcementsLoadError, setAnnouncementsLoadError] = useState<string | null>(null);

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
  const [branchHeroMediaId, setBranchHeroMediaId] = useState<number | null>(null);
  const [branchCrestMediaId, setBranchCrestMediaId] = useState<number | null>(null);
  const [warehouseRows, setWarehouseRows] = useState<HoursRow[]>([]);
  const [officeRows, setOfficeRows] = useState<HoursRow[]>([]);
  const [savingBranch, setSavingBranch] = useState(false);
  const [branchFeedback, setBranchFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  // Announcement form state
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingAnnouncementId, setDeletingAnnouncementId] = useState<number | null>(null);

  // Live, Scheduled, Ended and Hidden (slice W1). Until someone picks a tab, the first one with
  // announcements opens. A tab shows exactly the announcements its count says (the editor
  // opens in the form above the list, so it never needs its row pinned).
  const [chosenAnnouncementTab, setChosenAnnouncementTab] = useState<AnnouncementListTab | null>(
    () => readListParam("notice_list", ["live", "scheduled", "ended", "hidden"] as const),
  );
  const announcementTabs = tabsWithCounts(announcements, announcementTab, ANNOUNCEMENT_TABS);
  const shownAnnouncementTab = openTab(announcementTabs, chosenAnnouncementTab);
  const shownAnnouncements = announcements.filter(
    (item) => announcementTab(item) === shownAnnouncementTab,
  );

  function selectAnnouncementTab(next: AnnouncementListTab) {
    setChosenAnnouncementTab(next);
    writeListParam("notice_list", next);
    setConfirmDeleteId(null);
  }

  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annCtaLabel, setAnnCtaLabel] = useState("");
  const [annCtaUrl, setAnnCtaUrl] = useState("");
  const [annBranchId, setAnnBranchId] = useState<string>("");
  const [annTimezone, setAnnTimezone] = useState("Pacific/Guam");
  const [annStartsAt, setAnnStartsAt] = useState(() =>
    formatIsoForTimeZoneInput(new Date().toISOString(), "Pacific/Guam"),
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
    setBranchHeroMediaId(branch.hero_media_id ?? null);
    setBranchCrestMediaId(branch.crest_media_id ?? null);
    setWarehouseRows(
      Array.isArray(branch.hours_json?.warehouse) ? branch.hours_json.warehouse : [],
    );
    setOfficeRows(Array.isArray(branch.hours_json?.office) ? branch.hours_json.office : []);
    setBranchFeedback(null);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setAnnouncementsLoadError(null);
    const loadAnnouncements = async () => {
      if (!canViewAnnouncements) return null;
      try {
        return await api.listAnnouncements();
      } catch (err) {
        setAnnouncementsLoadError(
          err instanceof AdminApiError ? err.message : "Unable to load announcements right now.",
        );
        return null;
      }
    };
    try {
      if (canManageBranches) {
        const [branchesRes, announcementsRes] = await Promise.all([
          api.listBranches(),
          loadAnnouncements(),
        ]);

        setBranches(branchesRes.branches);
        setAnnouncements(announcementsRes?.announcements ?? []);
        setCanManageGlobal(announcementsRes?.can_manage_global ?? false);

        const writeBranches = announcementsRes?.manageable_branches ?? announcementsRes?.branches;
        const resolvedOptions: BranchRef[] =
          writeBranches && writeBranches.length > 0
            ? writeBranches
            : branchesRes.branches
                .filter((b) => canForBranch(me, "ambros.announcements", "manage", b.id))
                .map((b) => ({
                  id: b.id,
                  slug: b.slug,
                  name: b.name,
                  territory_code: b.territory_code,
                  timezone: b.timezone,
                }));
        setBranchOptions(resolvedOptions);

        const initialBranch = branchesRes.branches[0] ?? null;
        if (initialBranch) {
          setSelectedBranchId((prev) => {
            const existing = branchesRes.branches.find((b) => b.id === prev);
            const target = existing ?? initialBranch;
            hydrateBranchForm(target);
            return target.id;
          });

          const defaultWriteBranch = resolvedOptions[0];
          if (announcementsRes && !announcementsRes.can_manage_global && defaultWriteBranch) {
            setAnnBranchId(String(defaultWriteBranch.id));
            setAnnTimezone(defaultWriteBranch.timezone);
            setAnnStartsAt(
              formatIsoForTimeZoneInput(new Date().toISOString(), defaultWriteBranch.timezone),
            );
          }
        }
      } else {
        const announcementsRes = await loadAnnouncements();
        setBranches([]);
        setAnnouncements(announcementsRes?.announcements ?? []);
        setCanManageGlobal(announcementsRes?.can_manage_global ?? false);
        const resolvedOptions =
          announcementsRes?.manageable_branches ?? announcementsRes?.branches ?? [];
        setBranchOptions(resolvedOptions);

        if (announcementsRes && !announcementsRes.can_manage_global && resolvedOptions[0]) {
          setAnnBranchId(String(resolvedOptions[0].id));
          setAnnTimezone(resolvedOptions[0].timezone);
          setAnnStartsAt(
            formatIsoForTimeZoneInput(new Date().toISOString(), resolvedOptions[0].timezone),
          );
        }
      }
    } catch (err) {
      setLoadError(
        err instanceof AdminApiError
          ? err.message
          : canManageBranches
            ? "Unable to load island companies and announcements right now."
            : "Unable to load announcements right now.",
      );
    } finally {
      setLoading(false);
    }
  }, [api, canManageBranches, canViewAnnouncements, hydrateBranchForm, me]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedBranch = branches.find((b) => b.id === selectedBranchId) ?? null;
  // The Guam headquarters' address and phone are also the website's (homepage and footer).
  const isHeadquarters = selectedBranch?.slug === "guam-hq";
  const isBranchManagerOnly = !canManageGlobal;

  function handleSelectBranch(branch: AdminBranch) {
    setSelectedBranchId(branch.id);
    hydrateBranchForm(branch);
  }

  function handleChangeAnnouncementTimezone(nextTz: string) {
    const prevTz = annTimezone;
    const startsIso = parseTimeZoneInputToIso(annStartsAt, prevTz);
    const endsIso = parseTimeZoneInputToIso(annEndsAt, prevTz);
    setAnnTimezone(nextTz);
    if (startsIso) {
      setAnnStartsAt(formatIsoForTimeZoneInput(startsIso, nextTz));
    }
    if (endsIso) {
      setAnnEndsAt(formatIsoForTimeZoneInput(endsIso, nextTz));
    }
  }

  function handleChangeAnnouncementScope(nextBranchId: string) {
    setAnnBranchId(nextBranchId);
    const targetBranch = branchOptions.find((b) => String(b.id) === nextBranchId);
    const nextTz = targetBranch?.timezone ?? "Pacific/Guam";
    if (nextTz !== annTimezone) {
      handleChangeAnnouncementTimezone(nextTz);
    }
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

  // The island's two photos: Save waits while a new one uploads or is checked (slice M-Q1).
  const branchPhotoHold = usePhotoSaveHold();

  async function handleSaveBranch(event: FormEvent) {
    event.preventDefault();
    // A new photo still uploading (or being checked): Save waits for it.
    if (!selectedBranch || branchPhotoHold.holding) return;

    setSavingBranch(true);
    setBranchFeedback(null);

    try {
      const cleanedWarehouse = warehouseRows
        .map((r) => ({ days: r.days.trim(), hours: r.hours.trim() }))
        .filter((r) => r.days.length > 0 || r.hours.length > 0);
      const cleanedOffice = officeRows
        .map((r) => ({ days: r.days.trim(), hours: r.hours.trim() }))
        .filter((r) => r.days.length > 0 || r.hours.length > 0);

      const payload: AdminBranchUpdateInput = {
        address: branchAddress.trim() || null,
        map_url: branchMapUrl.trim() || null,
        phone: branchPhone.trim() || null,
        contact_email: branchEmail.trim() || null,
        description: branchDescription.trim() || null,
        external_consumer_url: branchExternalUrl.trim() || null,
        external_consumer_label: branchExternalLabel.trim() || null,
        hero_media_id: branchHeroMediaId,
        crest_media_id: branchCrestMediaId,
        hours_json: {
          warehouse: cleanedWarehouse,
          office: cleanedOffice,
        },
      };

      if (canEditHqFields) {
        payload.name = branchName.trim();
        payload.timezone = branchTimezone.trim();
      }

      const { branch: updated } = await api.updateBranch(selectedBranch.id, payload);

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
    const defaultTz =
      isBranchManagerOnly && branchOptions[0]
        ? branchOptions[0].timezone
        : (selectedBranch?.timezone ?? "Pacific/Guam");
    setEditingAnnouncementId(null);
    setAnnTitle("");
    setAnnBody("");
    setAnnCtaLabel("");
    setAnnCtaUrl("");
    setAnnBranchId(isBranchManagerOnly && branchOptions[0] ? String(branchOptions[0].id) : "");
    setAnnTimezone(defaultTz);
    setAnnStartsAt(formatIsoForTimeZoneInput(new Date().toISOString(), defaultTz));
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
    setAnnStartsAt(formatIsoForTimeZoneInput(item.starts_at, item.timezone));
    setAnnEndsAt(formatIsoForTimeZoneInput(item.ends_at, item.timezone));
    setAnnActive(item.active);
    setAnnouncementFeedback(null);
  }

  async function handleSaveAnnouncement(event: FormEvent) {
    event.preventDefault();
    setSavingAnnouncement(true);
    setAnnouncementFeedback(null);

    // Without global manage there's no Global option: keep the picked (or edited) branch, else
    // the first branch the person manages.
    const resolvedBranchId = annBranchId
      ? Number(annBranchId)
      : isBranchManagerOnly
        ? (branchOptions[0]?.id ?? null)
        : null;

    const activeTz = annTimezone.trim() || "Pacific/Guam";
    const startsIso = parseTimeZoneInputToIso(annStartsAt, activeTz) ?? new Date().toISOString();
    const endsIso = parseTimeZoneInputToIso(annEndsAt, activeTz);

    const payload = {
      title: annTitle.trim(),
      body: annBody.trim(),
      cta_label: annCtaLabel.trim() || null,
      cta_url: annCtaUrl.trim() || null,
      branch_id: resolvedBranchId,
      timezone: activeTz,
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

  async function handleConfirmDeleteAnnouncement(id: number) {
    setDeletingAnnouncementId(id);
    setAnnouncementFeedback(null);
    try {
      await api.deleteAnnouncement(id);
      setAnnouncements((prev) => prev.filter((item) => item.id !== id));
      if (editingAnnouncementId === id) {
        resetAnnouncementForm();
      }
      setConfirmDeleteId(null);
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
    } finally {
      setDeletingAnnouncementId(null);
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
        {canManageBranches
          ? "Loading island companies and announcements…"
          : "Loading announcements…"}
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
      {isBranchManagerOnly && (selectedBranch || branchOptions[0]) && (
        <div className="flex flex-wrap items-start gap-4">
          <span
            data-testid="branch-manager-scope-badge"
            className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800"
          >
            <Building2 className="h-3.5 w-3.5 text-[#E22526]" aria-hidden="true" />
            <span>Scoped to {(selectedBranch ?? branchOptions[0])!.name}</span>
          </span>
        </div>
      )}

      {/* Section 1: Branch Profile & Hours Editor (ambros.branches) */}
      {canManageBranches && (
        <section
          data-testid="branch-profile-section"
          className="rounded-xl border border-neutral-200 bg-white p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-[#E22526]" aria-hidden="true" />
              <h2 className="text-base font-bold text-neutral-950">
                Island Hub Profile &amp; Hours
              </h2>
            </div>

            {branches.length > 1 && (
              <div
                data-scroll-row
                role="tablist"
                aria-label="Select island company"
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
              <OpenOnSite page={recordPages.island(selectedBranch)} name={selectedBranch.name} />
              <fieldset
                disabled={!canForBranch(me, "ambros.branches", "manage", selectedBranch.id)}
                data-testid="branch-editor-fields"
                className="m-0 min-w-0 space-y-5 border-0 p-0"
              >
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5 text-sm">
                    <label className="block space-y-1.5">
                      <span className="font-medium text-neutral-800">Branch Display Name</span>
                      <input
                        type="text"
                        required
                        disabled={!canEditHqFields}
                        value={branchName}
                        onChange={(e) => setBranchName(e.target.value)}
                        className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950 disabled:bg-neutral-100 disabled:text-neutral-600"
                      />
                    </label>
                    {!canEditHqFields && (
                      <p className="text-xs text-neutral-500">Managed by headquarters.</p>
                    )}
                  </div>

                  <div className="space-y-1.5 text-sm">
                    <label className="block space-y-1.5">
                      <span className="font-medium text-neutral-800">Island time zone</span>
                      <select
                        disabled={!canEditHqFields}
                        value={branchTimezone}
                        onChange={(e) => setBranchTimezone(e.target.value)}
                        className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 disabled:bg-neutral-100 disabled:text-neutral-600"
                      >
                        {ISLAND_TIMEZONE_OPTIONS.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                        {!ISLAND_TIMEZONE_OPTIONS.includes(
                          branchTimezone as (typeof ISLAND_TIMEZONE_OPTIONS)[number],
                        ) && <option value={branchTimezone}>{branchTimezone}</option>}
                      </select>
                    </label>
                    {!canEditHqFields && (
                      <p className="text-xs text-neutral-500">Managed by headquarters.</p>
                    )}
                  </div>

                  <div className="space-y-1.5 text-sm">
                    <label htmlFor="branch-address" className="block">
                      <span className="font-medium text-neutral-800">Street Address</span>
                    </label>
                    {/* Several lines are kept as typed (the website shows them line by line). */}
                    <textarea
                      id="branch-address"
                      rows={3}
                      value={branchAddress}
                      onChange={(e) => setBranchAddress(e.target.value)}
                      aria-describedby={isHeadquarters ? "branch-address-help" : undefined}
                      className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                    />
                    {isHeadquarters ? (
                      <p id="branch-address-help" className="m-0 text-xs text-neutral-600">
                        This address and the phone below also show on the homepage and at the bottom
                        of every page of the website.
                      </p>
                    ) : null}
                  </div>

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
                    <span className="font-medium text-neutral-800">
                      External Consumer URL (HTTPS)
                    </span>
                    <input
                      type="url"
                      placeholder="https://currentcnmi.com"
                      value={branchExternalUrl}
                      onChange={(e) => setBranchExternalUrl(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                    />
                  </label>

                  <label className="block space-y-1.5 text-sm">
                    <span className="font-medium text-neutral-800">
                      External Consumer Button Label
                    </span>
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

                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <PhotoPicker
                    api={api}
                    slot="island_hero"
                    branchId={selectedBranch.id}
                    label="Main photo"
                    help="The big photo at the top of the island's page."
                    value={branchHeroMediaId}
                    fallback={selectedBranch.hero_media ?? null}
                    onChange={(id) => setBranchHeroMediaId(id)}
                    onCheckingChange={branchPhotoHold.track("hero")}
                    testId="island-hero"
                    altHint={nameHint(selectedBranch.name, "{name} main photo")}
                    disabled={!canForBranch(me, "ambros.branches", "manage", selectedBranch.id)}
                  />
                  <PhotoPicker
                    api={api}
                    slot="island_crest"
                    branchId={selectedBranch.id}
                    label="Crest"
                    help="The island's crest or emblem. Only photos safe for open pages."
                    value={branchCrestMediaId}
                    fallback={selectedBranch.crest_media ?? null}
                    onChange={(id) => setBranchCrestMediaId(id)}
                    onCheckingChange={branchPhotoHold.track("crest")}
                    testId="island-crest"
                    altHint={nameHint(selectedBranch.name, "{name} crest")}
                    disabled={!canForBranch(me, "ambros.branches", "manage", selectedBranch.id)}
                  />
                </div>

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
                                onChange={(e) =>
                                  updateHoursRow(kind, index, "days", e.target.value)
                                }
                                className="w-1/3 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-950"
                              />
                              <input
                                type="text"
                                aria-label={`${label} hours row ${index + 1}`}
                                placeholder="7:30 AM – 4:30 PM"
                                value={row.hours}
                                onChange={(e) =>
                                  updateHoursRow(kind, index, "hours", e.target.value)
                                }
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

                  <PhotoSaveHoldNote reason={branchPhotoHold.reason} />
                  <button
                    type="submit"
                    disabled={savingBranch || branchPhotoHold.holding}
                    className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg bg-[#E22526] px-4 py-2 text-sm font-semibold text-white hover:bg-[#c81e1f] disabled:opacity-60"
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>{savingBranch ? "Saving…" : "Save Branch Profile"}</span>
                  </button>
                </div>
              </fieldset>
            </form>
          ) : (
            <p className="text-sm text-neutral-600">
              No island companies are assigned to your staff profile ({me.staff_user.email}).
            </p>
          )}
        </section>
      )}

      {/* Section 2: Announcements CRUD (ambros.announcements) */}
      {canViewAnnouncements && (
        <section
          data-testid="announcements-manager-section"
          className="rounded-xl border border-neutral-200 bg-white p-5 sm:p-6 space-y-6"
        >
          <div className="flex items-center gap-2 border-b border-neutral-200 pb-4">
            <Megaphone className="h-5 w-5 text-[#E22526]" aria-hidden="true" />
            <h2 className="text-base font-bold text-neutral-950">
              Live &amp; Scheduled Announcements
            </h2>
          </div>

          {announcementsLoadError && (
            <p
              data-testid="announcements-load-error"
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
            >
              {announcementsLoadError}
            </p>
          )}

          {/* Create / Edit Announcement Form (needs ambros.announcements: manage) */}
          {canManageAnnouncements && !announcementsLoadError && (
            <form
              onSubmit={(e) => void handleSaveAnnouncement(e)}
              className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-950">
                  {editingAnnouncementId ? "Edit Announcement" : "New Announcement"}
                </h3>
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

                {canManageGlobal || branchOptions.length > 1 ? (
                  <label className="block space-y-1.5 text-sm">
                    <span className="font-medium text-neutral-800">Announcement Scope</span>
                    <select
                      value={annBranchId}
                      onChange={(e) => handleChangeAnnouncementScope(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
                    >
                      {canManageGlobal && (
                        <option value="">Global (all four island companies)</option>
                      )}
                      {branchOptions.map((branch) => (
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
                      Assigned Island Only ·{" "}
                      {branchOptions[0]?.name ?? branches[0]?.name ?? "Unassigned"}
                    </p>
                  </div>
                )}

                <label className="block space-y-1.5 text-sm md:col-span-2">
                  <span className="font-medium text-neutral-800">Announcement Message</span>
                  <textarea
                    rows={2}
                    required
                    placeholder="Warehouse will close at 12:00 PM on Friday."
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
                  />
                </label>

                <label className="block space-y-1.5 text-sm md:col-span-2">
                  <span className="font-medium text-neutral-800">
                    Announcement island time zone
                  </span>
                  <select
                    disabled={isBranchManagerOnly}
                    value={annTimezone}
                    onChange={(e) => handleChangeAnnouncementTimezone(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 disabled:bg-neutral-100 disabled:text-neutral-600"
                  >
                    {ISLAND_TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                    {!ISLAND_TIMEZONE_OPTIONS.includes(
                      annTimezone as (typeof ISLAND_TIMEZONE_OPTIONS)[number],
                    ) && <option value={annTimezone}>{annTimezone}</option>}
                  </select>
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="flex flex-wrap items-center justify-between gap-2 font-medium text-neutral-800">
                    <span>Starts At</span>
                    <span
                      data-testid="announcement-starts-timezone"
                      className="rounded bg-neutral-200 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-700"
                    >
                      {annTimezone}
                    </span>
                  </span>
                  <input
                    type="datetime-local"
                    required
                    value={annStartsAt}
                    onChange={(e) => setAnnStartsAt(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
                  />
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="flex flex-wrap items-center justify-between gap-2 font-medium text-neutral-800">
                    <span>Ends At (Auto-Expires)</span>
                    <span
                      data-testid="announcement-ends-timezone"
                      className="rounded bg-neutral-200 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-700"
                    >
                      {annTimezone}
                    </span>
                  </span>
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
                    placeholder="View island hours"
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
          )}

          {/* Announcements List */}
          <div className="space-y-3">
            {announcements.length === 0 ? (
              <div className="rounded-lg border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-600">
                No announcements created yet. Use the form above to publish a holiday or warehouse
                service notice.
              </div>
            ) : (
              <>
                <TabRow
                  label="Which announcements"
                  items={announcementTabs.map((tab) => ({
                    value: tab.value,
                    label: tab.label,
                    meta: `(${tab.count})`,
                  }))}
                  value={shownAnnouncementTab}
                  onSelect={selectAnnouncementTab}
                  panelClassName="space-y-3"
                >
                  {shownAnnouncements.length === 0 ? (
                    <div
                      className="rounded-lg border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-600"
                      data-testid="announcements-tab-empty"
                    >
                      {ANNOUNCEMENT_TAB_EMPTY[shownAnnouncementTab]}
                    </div>
                  ) : null}
                  {shownAnnouncements.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`announcement-row-${item.id}`}
                      className="flex flex-col justify-between gap-3 rounded-lg border border-neutral-200 p-4 sm:flex-row sm:items-start"
                    >
                      {/* The text takes the room that's left, so a long notice never squeezes the buttons. */}
                      <div
                        className="min-w-0 space-y-1.5 sm:min-w-[260px] sm:flex-1"
                        data-list-content
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${statusBadgeClasses(
                              item.status === "live" && item.publicly_visible === false
                                ? "inactive"
                                : item.status,
                            )}`}
                            data-testid={`announcement-status-${item.id}`}
                          >
                            {announcementStatusLabel(item)}
                          </span>
                          <span className="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-800">
                            {item.branch_name ?? "All islands"}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-neutral-950 [overflow-wrap:anywhere]">
                          {item.title}
                        </p>
                        <p className="text-sm text-neutral-700 [overflow-wrap:anywhere]">
                          {item.body}
                        </p>
                        <p className="text-sm text-neutral-600 tabular-nums">
                          Starts {plainWhen(item.starts_at, item.timezone)}
                          {item.ends_at
                            ? ` · Ends ${plainWhen(item.ends_at, item.timezone)}`
                            : " · Stays up until someone ends it"}
                        </p>
                      </div>

                      {/* min-w-0, not shrink-0: narrow screens wrap the buttons instead of cutting them off. */}
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <OpenOnSite page={recordPages.announcement(item)} name={item.title} />
                        {(item.branch_id === null
                          ? canManageGlobal
                          : canForBranch(me, "ambros.announcements", "manage", item.branch_id)) && (
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <Button onClick={() => handleEditAnnouncement(item)}>Edit</Button>

                            {confirmDeleteId === item.id ? (
                              <div
                                role="group"
                                aria-label={`Confirm delete ${item.title}`}
                                className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5"
                              >
                                <span className="text-sm font-medium text-red-900">
                                  Delete this announcement?
                                </span>
                                <Button
                                  variant="danger"
                                  disabled={deletingAnnouncementId === item.id}
                                  onClick={() => void handleConfirmDeleteAnnouncement(item.id)}
                                >
                                  {deletingAnnouncementId === item.id ? "Deleting…" : "Confirm"}
                                </Button>
                                <Button
                                  disabled={deletingAnnouncementId === item.id}
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <Button
                                onClick={() => setConfirmDeleteId(item.id)}
                                className="text-red-800"
                                icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </TabRow>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/** The screen: its one header, then the editor (which may still be loading). */
export function BranchesAnnouncementsView(props: BranchesAnnouncementsViewProps) {
  return (
    <div className="space-y-6">
      <ScreenHeader section={props.mode === "announcements_only" ? "announcements" : "branches"} />
      <BranchesAnnouncementsViewBody {...props} />
    </div>
  );
}
