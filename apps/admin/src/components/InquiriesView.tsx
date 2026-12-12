import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Inbox,
  Lock,
  Search,
} from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { canEverywhere, canForBranch } from "../lib/permissions";
import {
  URL_REPLACED_EVENT,
  KIND_WORDS,
  OUTCOME_WORDS,
  STATUS_FILTER_WORDS,
  STATUS_WORDS,
  ageInDays,
  ageTone,
  ageWords,
  formatWhen,
  isOpen,
} from "../lib/inquiryWords";
import type {
  AdminAssignableStaffRef,
  AdminInquiriesCounts,
  AdminInquiriesMeta,
  AdminInquiriesTabCounts,
  AdminInquiry,
  AdminMeResponse,
  BranchRef,
  InquiryKind,
  InquiryStatusFilter,
  InquiryTab,
} from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";
import { InquiryDetail, type Draft } from "./InquiryDetail";
import {
  ApiErrorMessage,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  InlineStatus,
  Select,
  TabRow,
  TextInput,
} from "../ui";

interface InquiriesViewProps {
  api: AdminApiClient;
  /** Drives the island filter from `/admin/me` permissions (never role names), and "Give it to me". */
  me?: Pick<AdminMeResponse, "permissions"> & { staff_user?: { id: number } };
}

type SortChoice = "" | "oldest" | "newest";

const STATUS_FILTERS: InquiryStatusFilter[] = ["open", "new", "assigned", "closed", "spam", "all"];
const KINDS = Object.keys(KIND_WORDS) as InquiryKind[];
const TABS: InquiryTab[] = ["mine", "unassigned", "all"];
const TAB_WORDS: Record<InquiryTab, string> = {
  mine: "Mine",
  unassigned: "Unassigned",
  all: "All",
};
const TAB_FILTER: Record<InquiryTab, "me" | "none" | ""> = {
  mine: "me",
  unassigned: "none",
  all: "",
};

interface Filters {
  tab: InquiryTab;
  status: InquiryStatusFilter;
  kind: InquiryKind | "";
  branchId: number | "";
  individualTeamOnly: boolean;
  query: string;
  sort: SortChoice;
  page: number;
}

function readInitialFilters(): Filters {
  const fallback: Filters = {
    tab: "all",
    status: "open",
    kind: "",
    branchId: "",
    individualTeamOnly: false,
    query: "",
    sort: "",
    page: 1,
  };
  if (typeof window === "undefined") return fallback;

  const params = new URLSearchParams(window.location.search);
  const rawStatus = params.get("inq_status")?.trim().toLowerCase() ?? "";
  const rawKind = params.get("inq_kind")?.trim().toLowerCase() ?? "";
  const rawTab = params.get("inq_tab")?.trim().toLowerCase() ?? "";
  const rawSort = params.get("inq_sort")?.trim().toLowerCase() ?? "";
  const rawBranch = params.get("inq_branch")?.trim() ?? "";
  const rawPage = params.get("inq_page")?.trim() ?? "";

  const kind = (KINDS as string[]).includes(rawKind) ? (rawKind as InquiryKind) : "";
  return {
    tab: (TABS as string[]).includes(rawTab) ? (rawTab as InquiryTab) : fallback.tab,
    status: (STATUS_FILTERS as string[]).includes(rawStatus)
      ? (rawStatus as InquiryStatusFilter)
      : fallback.status,
    kind,
    branchId: /^\d+$/.test(rawBranch) ? Number.parseInt(rawBranch, 10) : "",
    // "One team" only means something for sponsorships (or every topic).
    individualTeamOnly: params.get("inq_team_only") === "true" && teamOnlyApplies(kind),
    query: (params.get("inq_q") ?? "").trim().slice(0, 100),
    sort: rawSort === "oldest" || rawSort === "newest" ? rawSort : "",
    page: /^\d+$/.test(rawPage) ? Math.max(1, Number.parseInt(rawPage, 10)) : 1,
  };
}

function teamOnlyApplies(kind: InquiryKind | ""): boolean {
  return kind === "" || kind === "sponsorship";
}

function syncFiltersToUrl(filters: Filters) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const set = (key: string, value: string | null) => {
    if (value) params.set(key, value);
    else params.delete(key);
  };
  set("inq_tab", filters.tab === "all" ? null : filters.tab);
  set("inq_status", filters.status === "open" ? null : filters.status);
  set("inq_kind", filters.kind || null);
  set("inq_branch", filters.branchId === "" ? null : String(filters.branchId));
  set("inq_team_only", filters.individualTeamOnly ? "true" : null);
  set("inq_q", filters.query || null);
  set("inq_sort", filters.sort || null);
  set("inq_page", filters.page > 1 ? String(filters.page) : null);
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
  window.dispatchEvent(new Event(URL_REPLACED_EVENT));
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
  window.dispatchEvent(new Event(URL_REPLACED_EVENT));
}

function staffCanViewAllBranches(me?: Pick<AdminMeResponse, "permissions">): boolean | null {
  if (!me?.permissions) return null;
  return canEverywhere(me, "inquiries", "view");
}

const EMPTY_COUNTS: AdminInquiriesCounts = {
  total: 0,
  new: 0,
  assigned: 0,
  closed: 0,
  individual_team_requests: 0,
};

function statusCount(counts: AdminInquiriesCounts, status: InquiryStatusFilter): number {
  switch (status) {
    case "open":
      return counts.open ?? counts.new + counts.assigned;
    case "all":
      return counts.total;
    case "spam":
      return counts.spam ?? 0;
    default:
      return counts[status];
  }
}

/**
 * Inquiries (slice I1): find any inquiry by name, business, email, phone or reference; Mine,
 * Unassigned and All tabs; open work oldest first with how long it has waited; and each inquiry
 * opens under its row (InquiryDetail).
 */
export function InquiriesView({ api, me }: InquiriesViewProps) {
  const [initial] = useState(readInitialFilters);
  const derivedCanViewAll = staffCanViewAllBranches(me);
  const [filters, setFilters] = useState<Filters>(() => ({
    ...initial,
    branchId: derivedCanViewAll === false ? "" : initial.branchId,
  }));
  const [searchDraft, setSearchDraft] = useState(initial.query);

  const [inquiries, setInquiries] = useState<AdminInquiry[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [assignableStaff, setAssignableStaff] = useState<AdminAssignableStaffRef[]>([]);
  const [serverCanViewAllBranches, setServerCanViewAllBranches] = useState<boolean>(
    derivedCanViewAll ?? true,
  );
  const canViewAllBranches = derivedCanViewAll ?? serverCanViewAllBranches;
  const [meta, setMeta] = useState<AdminInquiriesMeta>({
    page: 1,
    per_page: 25,
    total_count: 0,
    total_pages: 1,
  });
  const [counts, setCounts] = useState<AdminInquiriesCounts>(EMPTY_COUNTS);
  const [tabCounts, setTabCounts] = useState<AdminInquiriesTabCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const myStaffId = me?.staff_user?.id ?? null;

  const update = (patch: Partial<Filters>) =>
    setFilters((prev) => ({ ...prev, page: 1, ...patch }));

  // Rows that stay put through reloads until the filters or page change: an inquiry opened from
  // an alert link that isn't on this page (at the top), and one someone just saved that no
  // longer matches (closed from the Open list), so it doesn't vanish with its "Saved" message.
  const filterKey = JSON.stringify(filters);
  const kept = useRef<{ key: string; rows: Array<{ inquiry: AdminInquiry; index: number }> }>({
    key: "",
    rows: [],
  });

  // Only the newest request's answer is used: a slow answer for an older search or tab can't
  // replace the list the person is now looking at.
  const requestId = useRef(0);

  const loadInquiries = useCallback(async () => {
    const ticket = ++requestId.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.listInquiries({
        status: filters.status,
        kind: filters.kind,
        branch_id: canViewAllBranches ? filters.branchId : "",
        individual_team_only: filters.individualTeamOnly,
        assigned_to: TAB_FILTER[filters.tab],
        q: filters.query,
        sort: filters.sort,
        page: filters.page,
      });
      if (ticket !== requestId.current) return;
      if (kept.current.key !== filterKey) kept.current = { key: filterKey, rows: [] };
      const next = [...data.inquiries];
      for (const { inquiry, index } of kept.current.rows) {
        if (!next.some((item) => item.id === inquiry.id)) {
          next.splice(Math.min(index, next.length), 0, inquiry);
        }
      }
      setInquiries(next);
      setBranches(data.branches);
      setAssignableStaff(data.assignable_staff);
      if (derivedCanViewAll === null) setServerCanViewAllBranches(data.can_view_all_branches);
      setCounts(data.counts);
      setTabCounts(data.tab_counts ?? null);
      setMeta(data.meta);
      if (data.meta && data.meta.page !== filters.page) {
        setFilters((prev) => ({ ...prev, page: data.meta.page }));
      }
      if (!data.can_view_all_branches && filters.branchId !== "") {
        setFilters((prev) => ({ ...prev, branchId: "" }));
      }
    } catch (err) {
      if (ticket === requestId.current) setLoadError(err);
    } finally {
      if (ticket === requestId.current) setLoading(false);
    }
  }, [api, filters, canViewAllBranches, derivedCanViewAll, filterKey]);

  useEffect(() => {
    syncFiltersToUrl({ ...filters, branchId: canViewAllBranches ? filters.branchId : "" });
  }, [filters, canViewAllBranches]);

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
      setExpandedId(inquiry.id);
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
    // A newer list load (another search or tab) started meanwhile wins: the linked inquiry isn't
    // pushed into a list it no longer belongs to.
    const ticket = requestId.current;
    Promise.resolve()
      .then(() => api.getInquiry(id))
      .then(({ inquiry }) => {
        if (ticket !== requestId.current) return;
        kept.current = { key: filterKey, rows: [{ inquiry, index: 0 }] };
        setInquiries((prev) => [inquiry, ...prev.filter((item) => item.id !== inquiry.id)]);
        show(inquiry);
      })
      .catch(() => {
        if (ticket !== requestId.current) return;
        setDeepLinkError(
          "That inquiry couldn't be opened. It may have been removed, or it's for an island you don't look after.",
        );
      });
  }, [api, loading, inquiries, filterKey]);

  function replaceInquiry(updated: AdminInquiry) {
    const index = inquiries.findIndex((item) => item.id === updated.id);
    // A save that lands after the list moved on (another topic, tab or search) isn't pinned into
    // a list it isn't part of.
    if (index === -1) return;
    if (kept.current.key !== filterKey) kept.current = { key: filterKey, rows: [] };
    kept.current.rows = [
      ...kept.current.rows.filter((row) => row.inquiry.id !== updated.id),
      { inquiry: updated, index },
    ];
    setInquiries((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  }

  const latest = useRef({ replace: replaceInquiry, load: loadInquiries });
  latest.current = { replace: replaceInquiry, load: loadInquiries };
  // Unsaved choices and note text per inquiry, so closing a row and opening it again keeps them.
  const drafts = useRef(new Map<number, { draft?: Draft; noteText?: string }>());

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    update({ query: searchDraft.trim().slice(0, 100) });
  }

  function clearSearch() {
    setSearchDraft("");
    update({ query: "" });
  }

  const effectiveSort = filters.sort || meta.sort || "newest";
  const searching = filters.query.length > 0;

  const list = (
    <div
      className="overflow-hidden rounded-xl border border-hairline bg-white"
      aria-busy={loading || undefined}
    >
      {loading && inquiries.length > 0 && (
        <p
          role="status"
          data-testid="inquiries-refreshing"
          className="border-b border-hairline px-4 py-2 text-sm text-neutral-600 sm:px-6"
        >
          Updating the list…
        </p>
      )}
      {meta.search?.limited && (
        <InlineStatus tone="info" className="m-4" data-testid="inquiries-search-limited">
          Names, emails and phone numbers were searched in the newest{" "}
          {meta.search.scan_limit.toLocaleString("en-US")} inquiries. References (INQ-…) were
          searched in all of them.
        </InlineStatus>
      )}
      {loading && inquiries.length === 0 ? (
        <p className="p-8 text-center text-[15px] text-neutral-600">Loading inquiries…</p>
      ) : inquiries.length === 0 ? (
        <div data-testid="inquiries-empty-state">
          <EmptyState
            icon={<Inbox aria-hidden="true" />}
            action={searching ? <Button onClick={clearSearch}>Clear the search</Button> : undefined}
          >
            {searching
              ? `No inquiries match "${filters.query}". Check the spelling, or try part of the name, email or phone number.`
              : filters.tab === "mine"
                ? "Nothing is assigned to you here. Inquiries given to you show up in this tab."
                : "No inquiries here right now. New ones show up as soon as customers send them."}
          </EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-hairline">
          {inquiries.map((inquiry) => {
            const expanded = expandedId === inquiry.id;
            const days = ageInDays(inquiry.created_at);
            const open = isOpen(inquiry.status);
            const canManage =
              !me?.permissions || canForBranch(me, "inquiries", "manage", inquiry.branch_id);
            return (
              <li key={inquiry.id} data-testid={`inquiry-row-${inquiry.id}`}>
                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={
                          inquiry.status === "new"
                            ? "danger"
                            : inquiry.status === "assigned"
                              ? "warning"
                              : inquiry.status === "closed"
                                ? "success"
                                : "neutral"
                        }
                      >
                        {STATUS_WORDS[inquiry.status]}
                        {inquiry.status === "closed" && inquiry.closing_outcome
                          ? ` · ${OUTCOME_WORDS[inquiry.closing_outcome]}`
                          : ""}
                      </Badge>
                      {open && (
                        <span data-testid={`inquiry-age-${inquiry.id}`}>
                          <Badge tone={ageTone(days)}>{ageWords(days)}</Badge>
                        </span>
                      )}
                      {inquiry.is_individual_team_request && (
                        <span data-testid="individual-team-badge">
                          <Badge tone="warning">One team</Badge>
                        </span>
                      )}
                      {inquiry.kind === "bulk_event" && inquiry.attested_21_plus && (
                        <Badge tone="success">Guests are 21+</Badge>
                      )}
                      {inquiry.legal_hold && <Badge tone="warning">Legal hold</Badge>}
                    </div>
                    <p className="text-[15px] font-semibold break-words text-neutral-950">
                      {inquiry.contact_name ?? "Details removed after 24 months"}
                      {inquiry.organization_name && (
                        <span className="font-normal text-neutral-700">
                          {" "}
                          · {inquiry.organization_name}
                        </span>
                      )}
                    </p>
                    <p className="truncate text-[15px] text-neutral-700">{inquiry.message}</p>
                    <p className="text-sm text-neutral-600">
                      {inquiry.assigned_to_staff_user_name
                        ? `With ${inquiry.assigned_to_staff_user_name}`
                        : "Nobody has it yet"}{" "}
                      · {inquiry.kind_label} · {inquiry.branch_name} · {inquiry.assigned_team_label}{" "}
                      · Came in {formatWhen(inquiry.created_at)} ·{" "}
                      <span className="font-mono">{inquiry.public_reference}</span>
                    </p>
                  </div>
                  <Button
                    onClick={() => setExpandedId(expanded ? null : inquiry.id)}
                    aria-expanded={expanded}
                    aria-controls={expanded ? `inquiry-detail-${inquiry.id}` : undefined}
                    aria-label={`${expanded ? "Close" : "Open"} the inquiry ${
                      inquiry.contact_name
                        ? `from ${inquiry.contact_name}`
                        : inquiry.public_reference
                    }`}
                    data-testid={`inquiry-toggle-${inquiry.id}`}
                    icon={
                      expanded ? (
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      )
                    }
                    fullWidthOnMobile
                  >
                    {expanded ? "Close" : "Open"}
                  </Button>
                </div>
                {expanded && (
                  <InquiryDetail
                    api={api}
                    inquiry={inquiry}
                    canManage={canManage}
                    assignableStaff={assignableStaff.filter(
                      (staff) =>
                        staff.can_manage_all_branches !== false ||
                        !Array.isArray(staff.branch_ids) ||
                        staff.branch_ids.includes(inquiry.branch_id),
                    )}
                    myStaffId={myStaffId}
                    drafts={drafts.current}
                    onUpdated={(updated) => {
                      // A save that finishes later uses the filters on screen then, not the
                      // ones when it started.
                      latest.current.replace(updated);
                      void latest.current.load();
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div
        data-testid="inquiries-pagination"
        className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-4 py-3 sm:px-6"
      >
        <span className="text-sm tabular-nums text-neutral-700">
          Page {filters.page} of {meta.total_pages} · {meta.total_count} matching
        </span>
        <div className="flex items-center gap-2">
          <Button
            disabled={filters.page <= 1 || loading}
            data-testid="inquiries-pagination-prev"
            onClick={() => setFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))}
            icon={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}
          >
            Previous
          </Button>
          <Button
            disabled={filters.page >= meta.total_pages || loading}
            data-testid="inquiries-pagination-next"
            onClick={() =>
              setFilters((prev) => ({ ...prev, page: Math.min(meta.total_pages, prev.page + 1) }))
            }
          >
            Next
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <section className="space-y-6" data-testid="admin-inquiries-view">
      <ScreenHeader section="inquiries" />

      <Card className="space-y-5">
        <form onSubmit={submitSearch} role="search" className="space-y-2">
          <Field
            label="Find an inquiry"
            id="inquiry-search"
            help="A reference (INQ-…) is found among every inquiry you can see. A name, business, email or phone number is looked for in your newest 2,000 inquiries."
          >
            <TextInput
              type="search"
              value={searchDraft}
              maxLength={100}
              onChange={(e) => setSearchDraft(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="primary"
              icon={<Search className="h-4 w-4" aria-hidden="true" />}
              data-testid="inquiry-search-submit"
            >
              Search
            </Button>
            {searching && (
              <Button variant="quiet" onClick={clearSearch} data-testid="inquiry-search-clear">
                Clear search
              </Button>
            )}
          </div>
        </form>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Show" id="admin-inq-status-filter">
            <Select
              value={filters.status}
              onChange={(e) => update({ status: e.target.value as InquiryStatusFilter })}
            >
              {STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>
                  {STATUS_FILTER_WORDS[status]} ({statusCount(counts, status)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Topic" id="admin-inq-kind-filter">
            <Select
              value={filters.kind}
              onChange={(e) => {
                const kind = e.target.value as InquiryKind | "";
                update({ kind, ...(teamOnlyApplies(kind) ? {} : { individualTeamOnly: false }) });
              }}
            >
              <option value="">All topics</option>
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_WORDS[kind]}
                </option>
              ))}
            </Select>
          </Field>
          {canViewAllBranches ? (
            <Field label="Island" id="admin-inq-branch-filter">
              <Select
                value={filters.branchId === "" ? "" : String(filters.branchId)}
                onChange={(e) =>
                  update({ branchId: e.target.value ? Number.parseInt(e.target.value, 10) : "" })
                }
              >
                <option value="">All islands</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-neutral-800">Island</p>
              <div
                data-testid="branch-scope-locked-badge"
                className="flex min-h-11 items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-100 px-3 text-[15px] text-neutral-800"
              >
                <Lock className="h-4 w-4 shrink-0 text-neutral-600" aria-hidden="true" />
                <span className="truncate">
                  {branches.map((b) => b.name).join(", ") || "Your island"}
                </span>
              </div>
            </div>
          )}
          <Field label="Order" id="admin-inq-sort">
            <Select
              value={effectiveSort}
              onChange={(e) => update({ sort: e.target.value as SortChoice })}
            >
              <option value="oldest">Oldest first (waiting longest)</option>
              <option value="newest">Newest first</option>
            </Select>
          </Field>
        </div>

        {teamOnlyApplies(filters.kind) && (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-neutral-900">
            <input
              type="checkbox"
              checked={filters.individualTeamOnly}
              onChange={(e) => update({ individualTeamOnly: e.target.checked })}
              data-testid="individual-team-filter-toggle"
              className="h-5 w-5 accent-[#e22526]"
            />
            <span>Only sponsorship requests for one team ({counts.individual_team_requests})</span>
          </label>
        )}
      </Card>

      {loadError !== null && (
        <ApiErrorMessage
          error={loadError}
          fallback="We couldn't load the inquiries. Try again."
          action={<Button onClick={() => void loadInquiries()}>Try again</Button>}
        />
      )}
      {deepLinkError && <InlineStatus tone="error">{deepLinkError}</InlineStatus>}

      <TabRow
        label="Whose inquiries"
        value={filters.tab}
        onSelect={(tab) => update({ tab })}
        items={TABS.map((tab) => ({
          value: tab,
          label: TAB_WORDS[tab],
          meta: tabCounts ? String(tabCounts[tab]) : undefined,
        }))}
        panelClassName="mt-3"
      >
        {list}
      </TabRow>
    </section>
  );
}
