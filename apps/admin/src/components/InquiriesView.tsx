import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Flag,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canEverywhere, canForBranch } from "../lib/permissions";
import type {
  AdminAssignableStaffRef,
  AdminInquiriesCounts,
  AdminInquiry,
  BranchRef,
  InquiryKind,
  InquiryStatus,
  AdminMeResponse,
} from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";
import { OptionList } from "../ui/OptionList";

interface InquiriesViewProps {
  api: AdminApiClient;
  /** Drives the branch filter from `/admin/me` permissions (never role names). */
  me?: Pick<AdminMeResponse, "permissions">;
}

const STATUS_OPTIONS: Array<{ value: InquiryStatus | ""; label: string }> = [
  { value: "", label: "All Statuses" },
  { value: "new", label: "New" },
  { value: "assigned", label: "Assigned" },
  { value: "closed", label: "Closed" },
];

const KIND_OPTIONS: Array<{ value: InquiryKind | ""; label: string }> = [
  { value: "", label: "All 5 Doors" },
  { value: "new_account", label: "Business Account" },
  { value: "bulk_event", label: "Bulk / Event Order" },
  { value: "sponsorship", label: "Sponsorship" },
  { value: "brand_partner", label: "Brand Partner" },
  { value: "general", label: "General Island" },
];

const STATUS_BADGE_CLASSES: Record<InquiryStatus, string> = {
  new: "border-red-200 bg-red-50 text-red-800",
  assigned: "border-amber-200 bg-amber-50 text-amber-900",
  closed: "border-emerald-200 bg-emerald-50 text-emerald-800",
};

const VALID_STATUSES = new Set<string>(["new", "assigned", "closed"]);
const VALID_KINDS = new Set<string>([
  "new_account",
  "bulk_event",
  "sponsorship",
  "brand_partner",
  "general",
]);

function readInitialFilters() {
  if (typeof window === "undefined") {
    return {
      status: "" as InquiryStatus | "",
      kind: "" as InquiryKind | "",
      branchId: "" as number | "",
      individualTeamOnly: false,
      page: 1,
    };
  }

  const params = new URLSearchParams(window.location.search);
  const rawStatus = params.get("inq_status")?.trim().toLowerCase() ?? "";
  const rawKind = params.get("inq_kind")?.trim().toLowerCase() ?? "";
  const rawBranch = params.get("inq_branch")?.trim() ?? "";
  const parsedBranch = /^\d+$/.test(rawBranch) ? Number.parseInt(rawBranch, 10) : "";
  const rawPage = params.get("inq_page")?.trim() ?? "";
  const parsedPage = /^\d+$/.test(rawPage) ? Math.max(1, Number.parseInt(rawPage, 10)) : 1;

  return {
    status: (VALID_STATUSES.has(rawStatus) ? rawStatus : "") as InquiryStatus | "",
    kind: (VALID_KINDS.has(rawKind) ? rawKind : "") as InquiryKind | "",
    branchId: parsedBranch as number | "",
    individualTeamOnly: params.get("inq_team_only") === "true",
    page: parsedPage,
  };
}

/**
 * The inquiry an alert email (or the "Who gets emails" problem list) links to: `?inquiry=<id>`.
 * Read once; the screen opens that inquiry and drops the parameter from the address.
 */
function readDeepLinkId(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("inquiry")?.trim() ?? "";
  return /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

function dropDeepLinkParam() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.delete("inquiry");
  window.history.replaceState(window.history.state, "", url);
}

function syncFiltersToUrl(filters: {
  status: InquiryStatus | "";
  kind: InquiryKind | "";
  branchId: number | "";
  individualTeamOnly: boolean;
  page: number;
}) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);

  if (filters.status) params.set("inq_status", filters.status);
  else params.delete("inq_status");

  if (filters.kind) params.set("inq_kind", filters.kind);
  else params.delete("inq_kind");

  if (filters.branchId !== "") params.set("inq_branch", String(filters.branchId));
  else params.delete("inq_branch");

  if (filters.individualTeamOnly) params.set("inq_team_only", "true");
  else params.delete("inq_team_only");

  if (filters.page > 1) params.set("inq_page", String(filters.page));
  else params.delete("inq_page");

  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

function staffCanViewAllBranches(me?: Pick<AdminMeResponse, "permissions">): boolean | null {
  if (!me?.permissions) return null;
  return canEverywhere(me, "inquiries", "view");
}

function formatDetailLabel(key: string): string {
  switch (key) {
    case "event_date":
      return "Event Date";
    case "estimated_headcount":
      return "Estimated Guests";
    case "estimated_cases":
      return "Estimated Cases";
    case "event_name":
      return "Event / League Name";
    case "sponsorship_scope":
      return "Sponsorship Scope";
    case "business_type":
      return "Business Type";
    case "brand_portfolio":
      return "Brand Portfolio";
    case "territory_interest":
      return "Target Territories";
    default:
      return key.replace(/_/g, " ");
  }
}

function formatDetailValue(key: string, value: string | number | boolean | null): string {
  if (key === "sponsorship_scope") {
    if (value === "individual_team") return "Individual Team Request";
    if (value === "league_or_major_event") return "League / Major Community Event";
  }
  return String(value ?? "");
}

function formatTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(parsed));
}

interface RowDraft {
  status: InquiryStatus;
  assignedToStaffUserId: string;
  internalNotes: string;
}

export function InquiriesView({ api, me }: InquiriesViewProps) {
  const initial = readInitialFilters();
  const derivedCanViewAll = staffCanViewAllBranches(me);
  const [statusFilter, setStatusFilter] = useState<InquiryStatus | "">(initial.status);
  const [kindFilter, setKindFilter] = useState<InquiryKind | "">(initial.kind);
  const [branchFilter, setBranchFilter] = useState<number | "">(
    derivedCanViewAll === false ? "" : initial.branchId,
  );
  const [individualTeamOnly, setIndividualTeamOnly] = useState<boolean>(initial.individualTeamOnly);
  const [page, setPage] = useState<number>(initial.page);

  const [inquiries, setInquiries] = useState<AdminInquiry[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [assignableStaff, setAssignableStaff] = useState<AdminAssignableStaffRef[]>([]);
  const [serverCanViewAllBranches, setServerCanViewAllBranches] = useState<boolean>(
    derivedCanViewAll ?? true,
  );
  const canViewAllBranches = derivedCanViewAll ?? serverCanViewAllBranches;
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [counts, setCounts] = useState<AdminInquiriesCounts>({
    total: 0,
    new: 0,
    assigned: 0,
    closed: 0,
    individual_team_requests: 0,
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [rowDrafts, setRowDrafts] = useState<Record<number, RowDraft>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [rowFeedback, setRowFeedback] = useState<
    Record<number, { kind: "success" | "error"; message: string }>
  >({});

  // An inquiry opened from an alert link that isn't on this page: it stays at the top (with its
  // "Saved" message) through reloads until the filters or page change.
  const filterKey = JSON.stringify([
    statusFilter,
    kindFilter,
    branchFilter,
    individualTeamOnly,
    page,
  ]);
  const pinned = useRef<{ inquiry: AdminInquiry; key: string } | null>(null);

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.listInquiries({
        status: statusFilter,
        kind: kindFilter,
        branch_id: canViewAllBranches ? branchFilter : "",
        individual_team_only: individualTeamOnly,
        page,
      });
      const pin = pinned.current;
      if (pin && pin.key !== filterKey) pinned.current = null;
      const keepPin =
        pinned.current !== null && !data.inquiries.some((item) => item.id === pin?.inquiry.id);
      setInquiries(keepPin && pin ? [pin.inquiry, ...data.inquiries] : data.inquiries);
      setBranches(data.branches);
      setAssignableStaff(data.assignable_staff);
      if (derivedCanViewAll === null) {
        setServerCanViewAllBranches(data.can_view_all_branches);
      }
      setCounts(data.counts);
      const meta = data.meta;
      setTotalPages(meta?.total_pages ?? 1);
      setTotalCount(meta?.total_count ?? data.inquiries.length);
      if (meta && meta.page !== page) {
        setPage(meta.page);
      }
      if (!data.can_view_all_branches && branchFilter !== "") {
        setBranchFilter("");
      }
    } catch (err) {
      if (err instanceof AdminApiError) {
        setLoadError(err.message);
      } else {
        setLoadError("Unable to load inquiries right now. Please retry.");
      }
    } finally {
      setLoading(false);
    }
  }, [
    api,
    statusFilter,
    kindFilter,
    branchFilter,
    individualTeamOnly,
    canViewAllBranches,
    derivedCanViewAll,
    page,
    filterKey,
  ]);

  useEffect(() => {
    syncFiltersToUrl({
      status: statusFilter,
      kind: kindFilter,
      branchId: canViewAllBranches ? branchFilter : "",
      individualTeamOnly,
      page,
    });
  }, [statusFilter, kindFilter, branchFilter, individualTeamOnly, canViewAllBranches, page]);

  useEffect(() => {
    void loadInquiries();
  }, [loadInquiries]);

  // A link from an alert email: open that inquiry once the first page has loaded, fetching it on
  // its own when it isn't on this page.
  const deepLinkId = useRef<number | null>(readDeepLinkId());
  useEffect(() => {
    const id = deepLinkId.current;
    if (id === null || loading) return;
    deepLinkId.current = null;
    dropDeepLinkParam();
    const show = (inquiry: AdminInquiry) => {
      openRow(inquiry);
      window.requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(
          `[data-testid="inquiry-row-${inquiry.id}"]`,
        );
        if (row && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "start" });
      });
    };
    const onPage = inquiries.find((item) => item.id === id);
    if (onPage) {
      show(onPage);
      return;
    }
    Promise.resolve()
      .then(() => api.getInquiry(id))
      .then(({ inquiry }) => {
        pinned.current = { inquiry, key: filterKey };
        setInquiries((prev) => [inquiry, ...prev.filter((item) => item.id !== inquiry.id)]);
        show(inquiry);
      })
      .catch(() =>
        setLoadError(
          "That inquiry couldn't be opened. It may have been removed, or it's for an island you can't see.",
        ),
      );
  }, [api, loading, inquiries, filterKey]);

  function handleToggleExpand(inquiry: AdminInquiry) {
    if (expandedId === inquiry.id) {
      setExpandedId(null);
      return;
    }
    openRow(inquiry);
  }

  function openRow(inquiry: AdminInquiry) {
    setExpandedId(inquiry.id);
    setRowDrafts((prev) => ({
      ...prev,
      [inquiry.id]: prev[inquiry.id] ?? {
        status: inquiry.status,
        assignedToStaffUserId: inquiry.assigned_to_staff_user_id
          ? String(inquiry.assigned_to_staff_user_id)
          : "",
        internalNotes: inquiry.internal_notes ?? "",
      },
    }));
  }

  function updateRowDraft(id: number, patch: Partial<RowDraft>) {
    setRowDrafts((prev) => {
      const current = prev[id] ?? {
        status: "new" as InquiryStatus,
        assignedToStaffUserId: "",
        internalNotes: "",
      };
      return { ...prev, [id]: { ...current, ...patch } };
    });
  }

  async function handleSaveRow(inquiry: AdminInquiry) {
    const draft = rowDrafts[inquiry.id];
    if (!draft) return;

    setSavingId(inquiry.id);
    setRowFeedback((prev) => {
      const next = { ...prev };
      delete next[inquiry.id];
      return next;
    });

    try {
      const { inquiry: updated } = await api.updateInquiry(inquiry.id, {
        status: draft.status,
        assigned_to_staff_user_id: draft.assignedToStaffUserId
          ? Number.parseInt(draft.assignedToStaffUserId, 10)
          : null,
        internal_notes: draft.internalNotes.trim() || null,
      });

      if (pinned.current?.inquiry.id === updated.id) {
        pinned.current = { ...pinned.current, inquiry: updated };
      }
      setInquiries((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setRowDrafts((prev) => ({
        ...prev,
        [updated.id]: {
          status: updated.status,
          assignedToStaffUserId: updated.assigned_to_staff_user_id
            ? String(updated.assigned_to_staff_user_id)
            : "",
          internalNotes: updated.internal_notes ?? "",
        },
      }));
      setRowFeedback((prev) => ({
        ...prev,
        [updated.id]: {
          kind: "success",
          message: `Saved (${updated.status}). Audit log recorded.`,
        },
      }));
      void loadInquiries();
    } catch (err) {
      const message =
        err instanceof AdminApiError ? err.message : "Could not save inquiry update right now.";
      setRowFeedback((prev) => ({
        ...prev,
        [inquiry.id]: { kind: "error", message },
      }));
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="space-y-6" data-testid="admin-inquiries-view">
      <ScreenHeader section="inquiries" />
      {/* Summary counts */}
      <div
        className="rounded-xl border p-5 sm:p-6 space-y-5"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <p className="text-sm text-neutral-600">Sorted by reason and island company.</p>
          <button
            type="button"
            onClick={() => void loadInquiries()}
            disabled={loading}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 active:scale-[0.97] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {/* Status Filter Chips (UI-01: horizontal single-row scroll) */}
        <div
          data-scroll-row="true"
          role="group"
          aria-label="Filter inquiries by status"
          className="flex flex-nowrap gap-2 overflow-x-auto pb-1 [scrollbar-width:none]"
        >
          {STATUS_OPTIONS.map((option) => {
            const isSelected = statusFilter === option.value;
            const badgeCount =
              option.value === ""
                ? counts.total
                : option.value === "new"
                  ? counts.new
                  : option.value === "assigned"
                    ? counts.assigned
                    : counts.closed;
            return (
              <button
                key={option.value || "all"}
                type="button"
                aria-pressed={isSelected}
                data-testid={`inquiry-status-filter-${option.value || "all"}`}
                onClick={() => {
                  setStatusFilter(option.value);
                  setPage(1);
                }}
                className={`inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-sm font-semibold transition-colors active:scale-[0.97] ${
                  isSelected
                    ? "border-neutral-950 bg-neutral-950 text-white"
                    : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50"
                }`}
              >
                <span>{option.label}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-xs tabular-nums ${
                    isSelected ? "bg-white/15 text-white" : "bg-neutral-100 text-neutral-700"
                  }`}
                >
                  {badgeCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Kind, Branch, and Individual-Team Filters */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label
              htmlFor="admin-inq-kind-filter"
              className="block text-xs font-semibold uppercase tracking-wider text-neutral-500"
            >
              Inquiry Door
            </label>
            <select
              id="admin-inq-kind-filter"
              value={kindFilter}
              onChange={(e) => {
                setKindFilter(e.target.value as InquiryKind | "");
                setPage(1);
              }}
              className="block w-full min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900"
            >
              {KIND_OPTIONS.map((opt) => (
                <option key={opt.value || "all"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-inq-branch-filter"
              className="block text-xs font-semibold uppercase tracking-wider text-neutral-500"
            >
              Island company
            </label>
            {canViewAllBranches ? (
              <select
                id="admin-inq-branch-filter"
                value={branchFilter === "" ? "" : String(branchFilter)}
                onChange={(e) => {
                  setBranchFilter(e.target.value ? Number.parseInt(e.target.value, 10) : "");
                  setPage(1);
                }}
                className="block w-full min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900"
              >
                <option value="">All island companies</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} ({branch.territory_code})
                  </option>
                ))}
              </select>
            ) : (
              <div
                data-testid="branch-scope-locked-badge"
                className="flex min-h-10 items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-2 text-sm font-medium text-neutral-800"
              >
                <Lock className="h-3.5 w-3.5 shrink-0 text-neutral-600" aria-hidden="true" />
                <span className="truncate">
                  {branches.map((b) => b.name).join(", ") || "Assigned Branch Only"}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-end">
            <label className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-50">
              <span className="inline-flex items-center gap-2">
                <Flag className="h-4 w-4 text-amber-700" aria-hidden="true" />
                <span>Individual Team Only ({counts.individual_team_requests})</span>
              </span>
              <input
                type="checkbox"
                checked={individualTeamOnly}
                onChange={(e) => {
                  setIndividualTeamOnly(e.target.checked);
                  setPage(1);
                }}
                data-testid="individual-team-filter-toggle"
                className="h-4 w-4 accent-[#e22526]"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Reserved top error slot */}
      {loadError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Inquiry Queue List with Inline Expand Below Selected Row (UI-07) */}
      <div
        className="overflow-hidden rounded-xl border"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        {loading && inquiries.length === 0 ? (
          <div className="p-8 text-center text-sm text-neutral-600">Loading routed inquiries…</div>
        ) : inquiries.length === 0 ? (
          <div className="p-8 text-center space-y-2" data-testid="inquiries-empty-state">
            <p className="text-base font-semibold text-neutral-950">No matching inquiries</p>
            <p className="text-sm text-neutral-600">
              Try clearing one of the filters above or check back once new submissions arrive.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {inquiries.map((inquiry) => {
              const isExpanded = expandedId === inquiry.id;
              const draft = rowDrafts[inquiry.id] ?? {
                status: inquiry.status,
                assignedToStaffUserId: inquiry.assigned_to_staff_user_id
                  ? String(inquiry.assigned_to_staff_user_id)
                  : "",
                internalNotes: inquiry.internal_notes ?? "",
              };
              const feedback = rowFeedback[inquiry.id];
              const detailEntries = Object.entries(inquiry.details_json || {}).filter(
                ([, val]) => val !== null && val !== undefined && String(val).trim().length > 0,
              );

              return (
                <li key={inquiry.id} data-testid={`inquiry-row-${inquiry.id}`}>
                  {/* Summary Row */}
                  <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-neutral-900">
                          {inquiry.public_reference}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${STATUS_BADGE_CLASSES[inquiry.status]}`}
                        >
                          {inquiry.status}
                        </span>
                        <span className="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-800">
                          {inquiry.kind_label}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-xs font-medium text-neutral-700">
                          {inquiry.branch_name}
                        </span>
                        {inquiry.is_individual_team_request && (
                          <span
                            data-testid="individual-team-badge"
                            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950"
                          >
                            <Flag className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>Individual Team Request</span>
                          </span>
                        )}
                        {inquiry.kind === "bulk_event" && inquiry.attested_21_plus && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                            <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>21+ Attested</span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-neutral-900">
                        <span className="font-semibold">{inquiry.contact_name}</span>
                        {inquiry.organization_name && (
                          <span className="text-neutral-600">{inquiry.organization_name}</span>
                        )}
                        <span className="text-xs text-neutral-500">
                          Team: {inquiry.assigned_team_label}
                        </span>
                        {inquiry.assigned_to_staff_user_name && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-700">
                            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            {inquiry.assigned_to_staff_user_name}
                          </span>
                        )}
                      </div>

                      <p className="truncate text-sm text-neutral-600">{inquiry.message}</p>
                      <p className="text-xs text-neutral-500">
                        Submitted {formatTimestamp(inquiry.created_at)}
                      </p>
                    </div>

                    <div className="shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleExpand(inquiry)}
                        aria-expanded={isExpanded}
                        data-testid={`inquiry-toggle-${inquiry.id}`}
                        className="inline-flex min-h-10 min-w-[116px] items-center justify-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 active:scale-[0.97]"
                      >
                        <span>{isExpanded ? "Close" : "Inspect"}</span>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Inline Detail & Triage Editor Directly Below Selected Row (UI-07) */}
                  {isExpanded && (
                    <div
                      data-testid={`inquiry-detail-panel-${inquiry.id}`}
                      className="border-t border-neutral-200 bg-neutral-50 px-4 py-5 sm:px-6 space-y-5"
                    >
                      {inquiry.is_individual_team_request && (
                        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
                          <Flag className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <p className="m-0">
                            <strong>Sponsorship Guideline Flag:</strong> Marked by submitter as an{" "}
                            <strong>Individual Team Request</strong> (outside Ambros / A-B&apos;s
                            primary league and major-event sponsorship focus).
                          </p>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        {/* Encrypted Contact & Message Details */}
                        <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3">
                          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                            Contact &amp; Submission Details
                          </h2>
                          <dl className="space-y-2 text-sm">
                            <div className="flex items-center gap-2 text-neutral-900">
                              <Mail
                                className="h-4 w-4 shrink-0 text-neutral-500"
                                aria-hidden="true"
                              />
                              <dd className="break-all font-medium">{inquiry.contact_email}</dd>
                            </div>
                            {inquiry.contact_phone && (
                              <div className="flex items-center gap-2 text-neutral-900">
                                <Phone
                                  className="h-4 w-4 shrink-0 text-neutral-500"
                                  aria-hidden="true"
                                />
                                <dd className="tabular-nums">{inquiry.contact_phone}</dd>
                              </div>
                            )}
                          </dl>

                          {detailEntries.length > 0 && (
                            <dl className="grid grid-cols-1 gap-2 border-t border-neutral-100 pt-3 text-sm sm:grid-cols-2">
                              {detailEntries.map(([key, val]) => (
                                <div key={key}>
                                  <dt className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                                    {formatDetailLabel(key)}
                                  </dt>
                                  <dd className="mt-0.5 font-medium text-neutral-900">
                                    {formatDetailValue(key, val)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          )}

                          <div className="border-t border-neutral-100 pt-3 space-y-1">
                            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                              Message
                            </p>
                            <p className="whitespace-pre-line text-sm leading-relaxed text-neutral-900">
                              {inquiry.message}
                            </p>
                          </div>
                        </div>

                        {/* Triage & Status Update Controls (inquiries manage for this branch;
                            viewers keep the details above) */}
                        <fieldset
                          disabled={
                            !!me?.permissions &&
                            !canForBranch(me, "inquiries", "manage", inquiry.branch_id)
                          }
                          data-testid={`inquiry-triage-fields-${inquiry.id}`}
                          className="m-0 min-w-0 rounded-lg border border-neutral-200 bg-white p-4 space-y-4"
                        >
                          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                            Triage &amp; Status Update
                          </h2>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <label
                                htmlFor={`inquiry-status-${inquiry.id}`}
                                className="block text-xs font-semibold text-neutral-700"
                              >
                                Status
                              </label>
                              <select
                                id={`inquiry-status-${inquiry.id}`}
                                value={draft.status}
                                onChange={(e) =>
                                  updateRowDraft(inquiry.id, {
                                    status: e.target.value as InquiryStatus,
                                  })
                                }
                                className="block w-full min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900"
                              >
                                <option value="new">New</option>
                                <option value="assigned">Assigned</option>
                                <option value="closed">Closed</option>
                              </select>
                            </div>

                            <div className="space-y-1">
                              <label
                                htmlFor={`inquiry-assignee-${inquiry.id}`}
                                className="block text-xs font-semibold text-neutral-700"
                              >
                                Assigned Staff Member
                              </label>
                              <select
                                id={`inquiry-assignee-${inquiry.id}`}
                                value={draft.assignedToStaffUserId}
                                onChange={(e) =>
                                  updateRowDraft(inquiry.id, {
                                    assignedToStaffUserId: e.target.value,
                                  })
                                }
                                className="block w-full min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900"
                              >
                                <option value="">Unassigned</option>
                                {
                                  <OptionList
                                    items={assignableStaff.filter(
                                      (staff) =>
                                        staff.can_manage_all_branches !== false ||
                                        !Array.isArray(staff.branch_ids) ||
                                        staff.branch_ids.includes(inquiry.branch_id),
                                    )}
                                    getId={(staff) => staff.id}
                                    getText={(staff) => staff.full_name}
                                  />
                                }
                              </select>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`inquiry-notes-${inquiry.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Internal Staff Notes (Encrypted, Never Logged to Audit Metadata)
                            </label>
                            <textarea
                              id={`inquiry-notes-${inquiry.id}`}
                              rows={3}
                              value={draft.internalNotes}
                              onChange={(e) =>
                                updateRowDraft(inquiry.id, { internalNotes: e.target.value })
                              }
                              placeholder="Add routing notes or next steps for your team…"
                              className="block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900"
                            />
                          </div>

                          {/* Reserved feedback slot (UI-07) */}
                          <div aria-live="polite" className="min-h-[24px]">
                            {feedback && (
                              <p
                                data-testid={`inquiry-save-feedback-${inquiry.id}`}
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                  feedback.kind === "success" ? "text-emerald-700" : "text-red-700"
                                }`}
                              >
                                {feedback.kind === "success" ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{feedback.message}</span>
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={savingId === inquiry.id}
                              data-testid={`inquiry-save-btn-${inquiry.id}`}
                              onClick={() => void handleSaveRow(inquiry)}
                              className="inline-flex min-h-10 min-w-[132px] items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white active:scale-[0.97] disabled:opacity-60"
                              style={{ backgroundColor: "var(--ambros-crimson)" }}
                            >
                              {savingId === inquiry.id ? "Saving…" : "Save Update"}
                            </button>
                          </div>
                        </fieldset>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div
          data-testid="inquiries-pagination"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3 text-xs text-neutral-600 sm:px-6"
        >
          <span className="tabular-nums">
            Page {page} of {totalPages} · {totalCount} matching
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              data-testid="inquiries-pagination-prev"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-800 hover:bg-neutral-50 active:scale-[0.97] disabled:opacity-50"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              data-testid="inquiries-pagination-next"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-800 hover:bg-neutral-50 active:scale-[0.97] disabled:opacity-50"
            >
              <span>Next</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
