import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminInquiriesFilters,
  AdminInquiry,
  InquiryClosingOutcome,
  InquiryKind,
  InquiryStatus,
} from "../types/admin";

// Synthetic inquiries for the harness (public repo: no real names, emails or numbers). Thirty on
// Guam and Saipan, so the list has two pages; the newest one (on page 2 when open work reads
// oldest first) is the search target the e2e looks
// for (e2e/admin-inquiries.spec.ts). Mirrors the API's rules: search across every page, the tabs,
// New ↔ Assigned with the assignee, an outcome to close, append-only notes and the handoff print.

const DAY = 24 * 60 * 60 * 1000;
const PER_PAGE = 25;
const ME = { id: 1, name: "Synthetic Owner" };
const STAFF = [ME, { id: 2, name: "Synthetic Marketer With A Long Name" }];
const KINDS: Array<[InquiryKind, string, string, string]> = [
  ["new_account", "Open a Business Account", "sales_accounts", "Sales & New Accounts"],
  ["bulk_event", "Bulk / Event Beverage Order", "events_orders", "Events & Bulk Orders"],
  ["sponsorship", "Sponsorship / Community Event", "marketing_community", "Marketing & Community"],
  ["general", "General Island Inquiry", "island_desk", "Island Desk"],
];
const BRANCHES = [
  { id: 1, slug: "guam", name: "Guam Branch" },
  { id: 2, slug: "saipan", name: "Saipan Branch" },
];

export interface InquiryRequest {
  action: "update" | "note" | "handoff";
  id: number;
  payload?: unknown;
}

function seed(now: number): AdminInquiry[] {
  return Array.from({ length: 30 }, (_, index) => {
    const id = index + 1;
    const [kind, kindLabel, team, teamLabel] = KINDS[index % KINDS.length]!;
    const branch = BRANCHES[index % 3 === 2 ? 1 : 0]!;
    const target = id === 1;
    // The target is the newest, so with open work oldest first it sits on page 2.
    const created = new Date(target ? now - 2 * 3_600_000 : now - (31 - index) * DAY).toISOString();
    return {
      id,
      public_reference: `INQ-20261201-SYN${String(id).padStart(3, "0")}`,
      kind,
      kind_label: kindLabel,
      assigned_team: team,
      assigned_team_label: teamLabel,
      branch_id: branch.id,
      branch_slug: branch.slug,
      branch_name: branch.name,
      contact_name: target ? "Synthetic Zephyrine Quintanilla" : `Synthetic Buyer ${id}`,
      contact_email: target
        ? "zephyrine.quintanilla.long.synthetic.address@example.test"
        : `buyer-${id}@example.test`,
      contact_phone: target
        ? "+1 (671) 000-0457"
        : id % 2 === 0
          ? `+1 (671) 000-03${String(id).padStart(2, "0")}`
          : null,
      organization_name: target ? "Synthetic Reef Traders Of The Western Pacific" : null,
      message: target
        ? "Synthetic message: we would like to open a wholesale account for two stores."
        : `Synthetic message ${id}.`,
      details_json: (kind === "sponsorship"
        ? { sponsorship_scope: "league_or_major_event" }
        : {}) as AdminInquiry["details_json"],
      attested_21_plus: kind === "bulk_event",
      is_individual_team_request: false,
      status: id % 5 === 0 ? "assigned" : "new",
      closing_outcome: null,
      assigned_to_staff_user_id: id % 5 === 0 ? 2 : null,
      assigned_to_staff_user_name: id % 5 === 0 ? STAFF[1]!.name : null,
      notes: [],
      is_sample: true,
      created_at: created,
      updated_at: created,
    };
  });
}

function invalid(message: string): AdminApiError {
  return new AdminApiError({
    status: 422,
    error: "validation_failed",
    code: "validation_failed",
    message,
  });
}

export function createInquiriesMock(requests: InquiryRequest[]): Partial<AdminApiClient> {
  const now = Date.now();
  let rows = seed(now);
  let nextNoteId = 1;
  const isOpen = (s: InquiryStatus) => s === "new" || s === "assigned";

  function find(id: number): AdminInquiry {
    const row = rows.find((r) => r.id === id);
    if (!row) {
      throw new AdminApiError({
        status: 404,
        error: "not_found",
        code: "inquiry_not_found",
        message: "We couldn't find that inquiry. It may have been removed.",
      });
    }
    return row;
  }

  function save(updated: AdminInquiry) {
    rows = rows.map((r) => (r.id === updated.id ? updated : r));
    return updated;
  }

  function matches(row: AdminInquiry, q: string): boolean {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = [row.contact_name, row.organization_name, row.contact_email]
      .join(" ")
      .toLowerCase();
    const digits = q.replace(/\D/g, "");
    return (
      row.public_reference.toLowerCase().includes(q.toLowerCase()) ||
      (words.length > 0 && words.every((w) => hay.includes(w))) ||
      (digits.length >= 3 &&
        !/\p{L}/u.test(q) &&
        (row.contact_phone ?? "").replace(/\D/g, "").includes(digits))
    );
  }

  return {
    listInquiries: async (filters: AdminInquiriesFilters = {}) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      let scope = rows.filter((r) => !filters.branch_id || r.branch_id === filters.branch_id);
      if (filters.kind) scope = scope.filter((r) => r.kind === filters.kind);
      const open = scope.filter((r) => isOpen(r.status));
      const tab_counts = {
        mine: open.filter((r) => r.assigned_to_staff_user_id === ME.id).length,
        unassigned: open.filter((r) => r.assigned_to_staff_user_id === null).length,
        all: open.length,
      };
      if (filters.assigned_to === "me")
        scope = scope.filter((r) => r.assigned_to_staff_user_id === ME.id);
      if (filters.assigned_to === "none")
        scope = scope.filter((r) => r.assigned_to_staff_user_id === null);
      const count = (s: InquiryStatus) => scope.filter((r) => r.status === s).length;
      const counts = {
        total: scope.filter((r) => r.status !== "spam").length,
        open: count("new") + count("assigned"),
        new: count("new"),
        assigned: count("assigned"),
        closed: count("closed"),
        spam: count("spam"),
        individual_team_requests: 0,
      };
      const status = filters.status || "all";
      scope = scope.filter((r) =>
        status === "all"
          ? r.status !== "spam"
          : status === "open"
            ? isOpen(r.status)
            : r.status === status,
      );
      const q = filters.q?.trim() ?? "";
      if (q) scope = scope.filter((r) => matches(r, q));
      const sort =
        filters.sort || (["new", "assigned", "open"].includes(status) ? "oldest" : "newest");
      scope.sort((a, b) => a.created_at.localeCompare(b.created_at) * (sort === "oldest" ? 1 : -1));
      const totalPages = Math.max(1, Math.ceil(scope.length / PER_PAGE));
      const page = Math.min(Math.max(1, filters.page ?? 1), totalPages);
      return {
        inquiries: scope.slice((page - 1) * PER_PAGE, page * PER_PAGE),
        branches: BRANCHES.map((b) => ({
          ...b,
          territory_code: b.id === 1 ? "GU" : "MP",
          timezone: "Pacific/Guam",
        })),
        assignable_staff: STAFF.map((s) => ({
          id: s.id,
          full_name: s.name,
          can_manage_all_branches: true,
        })),
        can_view_all_branches: true,
        meta: {
          page,
          per_page: PER_PAGE,
          total_count: scope.length,
          total_pages: totalPages,
          sort,
          search: q ? { query: q, scan_limit: 2000, limited: false } : null,
        },
        counts,
        tab_counts,
      };
    },
    getInquiry: async (id) => ({ inquiry: find(id) }),
    updateInquiry: async (id, payload) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      requests.push({ action: "update", id, payload });
      const row = find(id);
      const assignee =
        payload.assigned_to_staff_user_id !== undefined
          ? payload.assigned_to_staff_user_id
          : row.assigned_to_staff_user_id;
      let status = payload.status ?? row.status;
      if (payload.status === undefined && assignee !== row.assigned_to_staff_user_id) {
        if (assignee && status === "new") status = "assigned";
        if (!assignee && status === "assigned") status = "new";
      }
      if (status === "assigned" && !assignee)
        throw invalid("Choose who has it before marking it Assigned.");
      if (status === "new" && assignee)
        throw invalid("An inquiry someone has can't be New. Remove the person first.");
      const outcome: InquiryClosingOutcome | null =
        status !== "closed"
          ? null
          : payload.closing_outcome === undefined
            ? (row.closing_outcome ?? "done")
            : payload.closing_outcome;
      if (status === "closed" && !outcome) throw invalid("Choose how it ended before closing it.");
      return {
        inquiry: save({
          ...row,
          status,
          closing_outcome: outcome,
          assigned_to_staff_user_id: assignee ?? null,
          assigned_to_staff_user_name: STAFF.find((s) => s.id === assignee)?.name ?? null,
          updated_at: new Date().toISOString(),
        }),
        // As the API: the "given to you" email is queued for someone else, newly given it.
        assignee_alert_queued:
          !!assignee &&
          assignee !== ME.id &&
          assignee !== row.assigned_to_staff_user_id &&
          status === "assigned",
      };
    },
    addInquiryNote: async (id, body) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      requests.push({ action: "note", id, payload: body });
      const row = find(id);
      const note = {
        id: nextNoteId++,
        body,
        source: "staff" as const,
        author_staff_user_id: ME.id,
        author_name: ME.name,
        created_at: new Date().toISOString(),
      };
      return { note, inquiry: save({ ...row, notes: [...row.notes, note] }) };
    },
    printInquiryHandoff: async (id) => {
      requests.push({ action: "handoff", id });
      const row = find(id);
      return {
        handoff: {
          public_reference: row.public_reference,
          kind_label: row.kind_label,
          assigned_team_label: row.assigned_team_label,
          branch_name: row.branch_name,
          contact_name: row.contact_name ?? "",
          organization_name: row.organization_name,
          contact_email: row.contact_email ?? "",
          contact_phone: row.contact_phone,
          details_json: row.details_json,
          message: row.message ?? "",
          assigned_to_staff_user_name: row.assigned_to_staff_user_name,
          created_at: row.created_at,
          printed_at: new Date().toISOString(),
          printed_by: ME.name,
        },
      };
    },
  };
}
