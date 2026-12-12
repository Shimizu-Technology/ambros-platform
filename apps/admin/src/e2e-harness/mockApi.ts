import { AdminApiError, type AdminApiClient } from "../lib/api";
import { guamDayKey } from "../lib/activityLog";
import { createPickupDeskMock, type PickupDeskRequest } from "./pickupDeskMock";
import { createRewardsReportMock, type RewardsReportRequests } from "./rewardsReportMock";
import { createMediaMock, harnessMediaAccess, type MediaRequest } from "./mediaMock";
import { createRewardItemsMock } from "./rewardItemsMock";
import { createMembersMock } from "./membersMock";
import { createDrawingsMock } from "./drawingsMock";
import { createMessagesMock } from "./messagesMock";
import { createInquiriesMock, type InquiryRequest } from "./inquiriesMock";
import { createCareersMock, type CareerRequest } from "./careersMock";
import { OWNER_PERMISSIONS, permissionMap } from "../test/roleFixtures";
import { screenReaders } from "./screenFixtures";
import type {
  AccessSummary,
  AdminLeadershipProfile,
  AdminLegalSettings,
  AdminMeResponse,
  AdminStaffRole,
  AuditLogEntry,
  AuditLogQuery,
  AuditLogsResponse,
  NotificationProblem,
  NotificationRecipient,
  PermissionCatalog,
  PermissionKey,
  PermissionLevel,
  StaffRoleOption,
  StaffUser,
  StaffUsersListResponse,
} from "../types/admin";

// Synthetic fixtures only (public repo): the permission catalog mirrors
// api/app/services/staff_permission_catalog.rb so row labels have their real lengths.
const BOTH: PermissionLevel[] = ["view", "manage"];
const CATALOG: PermissionCatalog = {
  areas: [
    { slug: "ambros", label: "Ambros site" },
    { slug: "media", label: "Shared" },
    { slug: "current", label: "Current Guam" },
    { slug: "careers", label: "Careers and HR" },
    { slug: "inquiries", label: "Inquiries" },
    { slug: "pickup", label: "Rewards pickup" },
    { slug: "admin", label: "Admin" },
  ],
  permissions: (
    [
      ["ambros.brands", "ambros", "Brands and brand categories", "global", BOTH, false],
      ["ambros.history", "ambros", "History timeline", "global", BOTH, false],
      ["ambros.leadership", "ambros", "Leadership profiles", "global", BOTH, false],
      ["ambros.community", "ambros", "Community initiatives", "global", BOTH, false],
      ["ambros.events", "ambros", "Ambros events", "global", BOTH, false],
      [
        "ambros.homepage",
        "ambros",
        "Homepage hero, mosaic, photos and copy",
        "global",
        BOTH,
        false,
      ],
      ["ambros.announcements", "ambros", "Announcements", "branch", BOTH, false],
      ["ambros.contact_desks", "ambros", "Contact desks", "branch", BOTH, false],
      ["ambros.branches", "ambros", "Branch profiles and hours", "branch", BOTH, false],
      ["media.assets", "media", "Media library", "global", BOTH, false],
      [
        "current.events",
        "current",
        "Current Guam events and HåfaPass picks",
        "global",
        BOTH,
        false,
      ],
      ["current.promotions", "current", "Promotions and drops", "global", BOTH, false],
      [
        "current.rewards_catalog",
        "current",
        "Rewards shop items and pickup stores",
        "global",
        BOTH,
        false,
      ],
      ["current.qr_batches", "current", "Rewards QR batches", "global", BOTH, true],
      [
        "current.redemptions",
        "current",
        "Redemption oversight (cancel, no-show)",
        "global",
        BOTH,
        false,
      ],
      [
        "current.members",
        "current",
        "Look up a Rewards member's points and pickups",
        "global",
        ["view"],
        true,
      ],
      [
        "current.member_points",
        "current",
        "Add or take away a Rewards member's points",
        "global",
        ["manage"],
        true,
      ],
      [
        "current.member_accounts",
        "current",
        "Pause, unpause or close a Rewards member's account",
        "global",
        ["manage"],
        true,
      ],
      ["careers.jobs", "careers", "Job postings", "branch", BOTH, false],
      ["careers.templates", "careers", "Application form templates", "branch", BOTH, false],
      ["careers.applications", "careers", "Applicants and résumé downloads", "branch", BOTH, true],
      ["inquiries", "inquiries", "Customer inquiries", "branch", BOTH, false],
      ["pickup.fulfill", "pickup", "Look up and fulfill pickups", "store", ["manage"], false],
      ["admin.site_settings", "admin", "Legal copy and compliance settings", "global", BOTH, true],
      ["admin.audit_logs", "admin", "Activity log", "global", ["view"], true],
    ] as const
  ).map(([key, area, label, scope, levels, sensitive]) => ({
    key,
    area,
    label,
    scope,
    levels: [...levels],
    sensitive,
  })),
};

const ALL_MANAGE = Object.fromEntries(
  CATALOG.permissions.map((p) => [p.key, p.levels.includes("manage") ? "manage" : "view"]),
) as Record<PermissionKey, PermissionLevel>;

const SUMMARY: AccessSummary = {
  owner: false,
  sentences: ["Can edit Current Guam events and promotions.", "Can't see the Ambros site or HR."],
  can_edit: [],
  can_view: [],
  hidden_areas: [],
  mfa_required: false,
};

function role(
  id: number,
  slug: string,
  name: string,
  permissions: Record<PermissionKey, PermissionLevel>,
  extra: Partial<AdminStaffRole> = {},
): AdminStaffRole {
  return {
    id,
    slug,
    name,
    description: null,
    built_in: true,
    is_owner: false,
    permissions,
    default_permissions: permissions,
    holders: [],
    ...extra,
  };
}

const ROLES: AdminStaffRole[] = [
  role(1, "owner", "Owner", ALL_MANAGE, { is_owner: true }),
  role(2, "ambros-site-editor", "Ambros site editor", {
    "ambros.brands": "manage",
    "ambros.homepage": "manage",
  }),
  role(3, "current-guam-marketing", "Current Guam marketing", {
    "current.events": "manage",
    "current.promotions": "manage",
  }),
  role(4, "hr", "HR", { "careers.applications": "manage", "careers.jobs": "manage" }),
  role(5, "island-manager", "Island manager", { "ambros.branches": "manage", inquiries: "manage" }),
  role(6, "inquiries-desk", "Inquiries desk", { inquiries: "manage" }),
  role(7, "pickup-staff", "Pickup staff", { "pickup.fulfill": "manage" }),
  role(8, "read-only", "Read-only", { "ambros.brands": "view" }),
  role(
    9,
    "custom-9",
    "Weekend events and promotions helpers",
    { "current.events": "view" },
    {
      built_in: false,
    },
  ),
];

const BRANCHES = [
  { id: 1, slug: "guam", name: "Guam Branch", territory_code: "GU", timezone: "Pacific/Guam" },
  {
    id: 2,
    slug: "saipan",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
  },
];

function person(id: number, fullName: string, email: string, roleId: number): StaffUser {
  const r = ROLES.find((x) => x.id === roleId)!;
  return {
    id,
    clerk_user_id: `user_${id}`,
    email,
    full_name: fullName,
    active: true,
    status: id === 3 ? "invited" : "active",
    invited_at: "2026-12-08T01:00:00Z",
    mfa_required: false,
    mfa_verified_at: null,
    deactivated_at: null,
    is_owner: r.is_owner,
    roles: [
      {
        role_id: r.id,
        role_slug: r.slug,
        role_name: r.name,
        is_owner: r.is_owner,
        scope: "all",
        branch_id: null,
        pickup_store_id: null,
      },
    ],
    access_summary: SUMMARY,
    created_at: "2026-12-08T01:00:00Z",
    updated_at: "2026-12-08T01:00:00Z",
  };
}

const STAFF: StaffUser[] = [
  person(1, "Synthetic Owner", "owner@example.test", 1),
  person(2, "Synthetic Marketer With A Long Name", "marketing.team.lead@example.test", 3),
  person(3, "Synthetic Invitee", "invitee@example.test", 6),
];

const OPTIONS: StaffRoleOption[] = ROLES.map((r) => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  description: r.description,
  built_in: r.built_in,
  is_owner: r.is_owner,
  permissions: r.permissions,
}));

function leader(id: number, name: string, title: string): AdminLeadershipProfile {
  return {
    id,
    slug: `synthetic-leader-${id}`,
    name,
    title,
    generation_label: id === 1 ? "Second generation" : null,
    photo_media_id: null,
    photo: null,
    position: id * 10,
    active: true,
    created_at: "2026-12-08T01:00:00Z",
    updated_at: "2026-12-08T01:00:00Z",
  };
}

const LEADERS: AdminLeadershipProfile[] = [
  leader(1, "Synthetic Leader One", "President"),
  leader(2, "Synthetic Leader With A Rather Long Name", "Vice President, Sales and Marketing"),
  leader(3, "Synthetic Leader Three", "General Manager"),
];

/**
 * Test hooks for e2e/admin-reorder.spec.ts: every reorder request the screen sent, and a way to
 * change the stored order as if another browser tab had (the next stale request then gets 409).
 */
export interface HarnessHooks {
  reorderRequests: { ids: number[]; expectedIds: number[] }[];
  reorderLeadersElsewhere: (ids: number[]) => void;
  /** Every pickup desk action (e2e/admin-pickup-desk.spec.ts). */
  pickupRequests: PickupDeskRequest[];
  /** Every Photos screen call (e2e/admin-media-library.spec.ts). */
  mediaRequests: MediaRequest[];
  /** The pixel size of the last photo sent to storage (e2e/admin-upload-queue.spec.ts). */
  lastStoredImageSize?: { width: number; height: number };
  /** The alpha of the last stored photo's top-left pixel (0 is see-through). */
  lastStoredCornerAlpha?: number | null;
  /** Red at the last stored photo's top-left and top-right corners. */
  lastStoredCornersRed?: [number, number] | null;
  /** While true, the harness keeps status answers waiting. */
  holdStatus?: boolean;
  /** Every inquiry change, note and print (e2e/admin-inquiries.spec.ts). */
  inquiryRequests: InquiryRequest[];
  /** POST me/welcome_seen calls (slice SI1). */
  welcomeSeen?: number;
  /** Every job change and applicant search (e2e/admin-careers.spec.ts). */
  careerRequests: CareerRequest[];
  /** Member list downloads and daily limit saves (e2e/admin-rewards-report.spec.ts). */
  reportRequests: RewardsReportRequests;
}

declare global {
  interface Window {
    __ambrosHarness?: HarnessHooks;
  }
}

const HOUR = 3_600_000;

function activity(
  id: number,
  hoursAgo: number,
  action: string,
  summary: string,
  area: AuditLogEntry["area"],
  by: "owner" | "marketer" | "system",
  metadata: Record<string, unknown> = {},
): AuditLogEntry {
  const staffId = by === "owner" ? 1 : by === "marketer" ? 2 : null;
  return {
    id,
    actor_staff_user_id: staffId,
    actor_role: staffId ? "owner" : "system",
    action,
    target_type: action.startsWith("brand") ? "Brand" : "StaffUser",
    target_id: String(100 + id),
    metadata_json: metadata,
    request_id: staffId ? `req-${id}-7f3a9c2e4b1d8f6a` : null,
    created_at: new Date(Date.now() - hoursAgo * HOUR).toISOString(),
    summary,
    actor: staffId
      ? {
          kind: "staff",
          name: staffId === 1 ? "Synthetic Owner" : "Synthetic Marketer With A Long Name",
          staff_user_id: staffId,
        }
      : { kind: "system", name: "Automatic" },
    area,
    automatic: !staffId,
    known_action: true,
  };
}

const STAFF_AREA = { key: "staff", label: "Staff & roles" } as const;
const SITE_AREA = { key: "ambros", label: "Ambros site" } as const;
const SYSTEM_AREA = { key: "system", label: "System" } as const;

// Synthetic entries with realistic lengths, newest first: today, yesterday and last week.
const ACTIVITY: AuditLogEntry[] = [
  activity(
    1,
    0.2,
    "staff.invited",
    "Synthetic Owner invited Synthetic Invitee (Inquiries desk · American Samoa Branch, Island manager · Saipan Branch)",
    STAFF_AREA,
    "owner",
    { assignments: [{ role_slug: "inquiries-desk", branch_id: 4 }] },
  ),
  activity(
    2,
    0.5,
    "preview.pii_purged",
    "Automatic: removed old test data from the preview site (4 applications, 9 inquiries)",
    SYSTEM_AREA,
    "system",
  ),
  activity(
    3,
    0.6,
    "preview.pii_purged",
    "Automatic: removed old test data from the preview site (4 applications, 9 inquiries)",
    SYSTEM_AREA,
    "system",
  ),
  activity(
    4,
    1,
    "brand.updated",
    "Synthetic Marketer With A Long Name edited the brand Island Lager Extra Long Seasonal Name (summary, main photo, tasting notes and 2 more)",
    SITE_AREA,
    "marketer",
    { slug: "island-lager-extra-long-seasonal-name", updated_fields: ["summary"] },
  ),
  activity(
    5,
    26,
    "staff_role.updated",
    "Synthetic Owner changed what “Weekend events and promotions helpers” can do: can now edit Promotions and drops; can no longer see Rewards QR batches (affects 3 people)",
    STAFF_AREA,
    "owner",
  ),
  activity(
    6,
    27,
    "cms.seed_bundle_loaded",
    "Automatic: loaded starter content into the site",
    SYSTEM_AREA,
    "system",
  ),
  activity(
    7,
    24 * 6,
    "brand.deleted",
    "Synthetic Owner deleted the brand Island Lager 01",
    SITE_AREA,
    "owner",
    { slug: "island-lager-01" },
  ),
];

function listActivity(query: AuditLogQuery = {}): AuditLogsResponse {
  const rows = ACTIVITY.filter((entry) => {
    if (query.actor === "system" && !entry.automatic) return false;
    if (query.actor === "member" && entry.actor.kind !== "member") return false;
    if (
      query.actor &&
      /^\d+$/.test(query.actor) &&
      String(entry.actor_staff_user_id) !== query.actor
    )
      return false;
    if (query.area && entry.area.key !== query.area) return false;
    if (query.includeAutomatic === false && query.actor !== "system" && entry.automatic)
      return false;
    const day = guamDayKey(entry.created_at);
    if (query.from && day < query.from) return false;
    if (query.to && day > query.to) return false;
    return true;
  });
  return {
    audit_logs: rows,
    pagination: { page: 1, per_page: 25, total_count: rows.length, total_pages: 1 },
    filters: {
      people: [
        { id: 2, name: "Synthetic Marketer With A Long Name" },
        { id: 1, name: "Synthetic Owner" },
      ],
      areas: [],
    },
  };
}

// The seeded legal text, exactly as api/app/models/site_setting.rb stores it, so the Playwright
// checks can prove it opens and saves back unchanged.
const SEED_LEGAL: AdminLegalSettings = {
  id: 1,
  age_gate_copy_version: 1,
  age_gate_last_asked_at: null,
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  terms_markdown: `# Terms of Use

These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.

## Responsible Beverage Marketing (21+)

Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

## Tobacco Corporate Information

Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.`,
  privacy_markdown: `# Privacy Policy

Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

## Age checks

The Ambros Inc. site has no age check and sets no age cookie. Current Guam checks age once, when a member joins Rewards, and never keeps the date of birth.`,
  applicant_privacy_notice:
    "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.",
  applicant_notice_version: "2026-12-v1",
  // Shortened Current Guam pages (the real ones are in api/app/models/legal_page_defaults.rb).
  current_terms_markdown: `# Points

Each code from a participating 12-pack adds points to your account once. Points can’t be sold or transferred, and have no cash value.`,
  current_privacy_markdown: `# What we collect

Your mobile number, an optional email for receipts, the date and method of your age check, your points and your pickups.`,
  current_official_rules_markdown: `# No purchase necessary

**NO PURCHASE NECESSARY TO ENTER OR WIN.** A purchase does not improve your chances of winning.`,
  terms_updated_at: "2026-12-03T03:00:00Z",
  privacy_updated_at: "2026-12-11T03:00:00Z",
  applicant_privacy_notice_updated_at: "2026-12-05T03:00:00Z",
  current_terms_updated_at: "2026-12-11T03:00:00Z",
  current_privacy_updated_at: "2026-12-11T03:00:00Z",
  current_official_rules_updated_at: "2026-12-11T03:00:00Z",
  updated_by_staff_user_id: 1,
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
};

// Saved legal settings and every PATCH body, kept in sessionStorage so a page reload reads back
// what was saved (the "save, reload, identical" check) and the spec can read the exact payloads.
export const LEGAL_STORE_KEY = "harness.legal";
export const LEGAL_PATCHES_KEY = "harness.legalPatches";

function readLegal(): AdminLegalSettings {
  const raw = window.sessionStorage.getItem(LEGAL_STORE_KEY);
  return raw ? (JSON.parse(raw) as AdminLegalSettings) : SEED_LEGAL;
}

// "Who gets emails" (slice N1a): synthetic addresses on example.test, one long one to test wrapping,
// and two alert emails that didn't go out.
const RECIPIENT_BRANCHES = [
  { id: 1, name: "Guam" },
  {
    id: 2,
    name: "Saipan (Commonwealth of the Northern Mariana Islands)",
  },
];
const RECIPIENT_TEAMS = [
  { key: "sales_accounts", label: "Sales & New Accounts" },
  { key: "events_orders", label: "Events & Bulk Orders" },
  { key: "marketing_community", label: "Marketing & Community" },
  { key: "brand_partnerships", label: "Brand Partnerships" },
  { key: "island_desk", label: "Island Desk" },
];
const PERSONAL = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com"];

function createRecipientsMock(testSite: boolean): Partial<AdminApiClient> {
  let nextId = 10;
  let recipients: NotificationRecipient[] = [
    {
      id: 1,
      alert_kind: "new_inquiry",
      team: "sales_accounts",
      team_label: "Sales & New Accounts",
      branch_id: 1,
      branch_name: "Guam",
      email: "sales-desk@example.test",
      created_at: "2026-12-09T00:00:00Z",
    },
    {
      id: 2,
      alert_kind: "new_inquiry",
      team: null,
      team_label: null,
      branch_id: null,
      branch_name: null,
      email: "a.very.long.backup.address.for.every.island@operations.example.test",
      created_at: "2026-12-09T00:00:00Z",
    },
  ];
  const problems: NotificationProblem[] = [
    {
      id: 7,
      alert_kind: "new_application",
      subject_id: 31,
      reference: "APP-20261210-ABC123",
      branch_name: "Saipan (Commonwealth of the Northern Mariana Islands)",
      problem_code: "no_recipient",
      problem: "Nobody is set up to get this email. Add someone below.",
      attempts: 1,
      created_at: "2026-12-10T01:00:00Z",
    },
    {
      id: 8,
      alert_kind: "new_inquiry",
      subject_id: 42,
      reference: "INQ-20261210-XYZ789",
      branch_name: "Guam",
      problem_code: "provider_unavailable",
      problem: "The email service couldn't be reached, even after several tries.",
      attempts: 5,
      created_at: "2026-12-10T02:00:00Z",
    },
  ];
  return {
    listNotificationRecipients: async () => ({
      recipients: [...recipients],
      branches: RECIPIENT_BRANCHES,
      teams: RECIPIENT_TEAMS,
      // Fixed: the real routing lives on the server (StaffAlertEmail.route). Long names and a
      // long address check that the table wraps on a phone.
      routes: {
        new_inquiry: [
          {
            branch_id: 1,
            branch_name: "Guam",
            groups: [
              {
                teams: ["Sales & New Accounts"],
                addresses: ["sales-desk@example.test"],
                source: "team_island",
                reason: "Set for this team on this island",
              },
              {
                teams: [
                  "Events & Bulk Orders",
                  "Marketing & Community",
                  "Brand Partnerships",
                  "Island Desk",
                ],
                addresses: ["guam-contact@example.test"],
                source: "island_contact",
                reason: "The island's contact email (from the Islands screen)",
              },
            ],
          },
          {
            branch_id: 2,
            branch_name: RECIPIENT_BRANCHES[1]!.name,
            groups: [
              {
                teams: [],
                addresses: ["a.very.long.backup.address.for.every.island@operations.example.test"],
                source: "every_team_every_island",
                reason: "Set for every team on every island",
              },
            ],
          },
        ],
        new_application: RECIPIENT_BRANCHES.map((b) => ({
          branch_id: b.id,
          branch_name: b.name,
          groups:
            b.id === 1
              ? [
                  {
                    teams: [],
                    addresses: ["guam-contact@example.test"],
                    source: "island_contact",
                    reason: "The island's contact email (from the Islands screen)",
                  },
                ]
              : [
                  {
                    teams: [],
                    addresses: [],
                    source: "nobody",
                    reason: "Nobody, so this email won't be sent",
                  },
                ],
        })),
      },
      problems,
      last_delivered_at: { new_inquiry: "2026-12-10T03:00:00Z" },
      test_site: testSite,
    }),
    createNotificationRecipient: async (input) => {
      const email = input.email.trim().toLowerCase();
      if (PERSONAL.includes(email.split("@")[1] ?? "")) {
        throw new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message:
            "Email must be a work address. Personal addresses like Gmail can't get these emails",
        });
      }
      const branch = RECIPIENT_BRANCHES.find((b) => b.id === input.branch_id);
      const team = RECIPIENT_TEAMS.find((t) => t.key === input.team);
      const recipient: NotificationRecipient = {
        id: nextId++,
        alert_kind: input.alert_kind,
        team: team?.key ?? null,
        team_label: team?.label ?? null,
        branch_id: branch?.id ?? null,
        branch_name: branch?.name ?? null,
        email,
        created_at: "2026-12-10T04:00:00Z",
      };
      recipients = [...recipients, recipient];
      return { recipient };
    },
    deleteNotificationRecipient: async (id) => {
      recipients = recipients.filter((r) => r.id !== id);
      return {};
    },
    sendNotificationTest: async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { sent: true, test_site: testSite };
    },
  };
}

/**
 * In-memory admin API: just enough for the shell, Staff, Roles, Legal pages, Leadership,
 * Activity log and Who gets emails.
 */
export function createHarnessApi(): AdminApiClient {
  let leaders = [...LEADERS];
  const hooks: HarnessHooks = {
    reorderRequests: [],
    reorderLeadersElsewhere: (ids) => {
      leaders = ids.map((id) => leaders.find((l) => l.id === id)!);
    },
    pickupRequests: [],
    mediaRequests: [],
    inquiryRequests: [],
    careerRequests: [],
    reportRequests: { exports: [], rules: [] },
  };
  if (typeof window !== "undefined") window.__ambrosHarness = hooks;

  // `?as=pickup` signs in as pickup-only staff, `?as=viewer` as someone who can only look at the
  // photo library; `?platform=preview` is the test site.
  const params = new URLSearchParams(window.location.search);
  const pickupOnly = params.get("as") === "pickup";
  const photoViewer = params.get("as") === "viewer";
  // `?as=members`: someone who can look members up and nothing else (no Pickups list).
  const membersOnly = params.get("as") === "members";
  const platformMode = params.get("platform") === "preview" ? "preview" : "production";
  const me: AdminMeResponse = membersOnly
    ? {
        staff_user: { ...STAFF[2]!, full_name: "Synthetic Rewards Helper" },
        mfa_required: true,
        mfa_verified: true,
        is_owner: false,
        permitted_sections: ["dashboard", "members"],
        permissions: {
          "current.members": {
            view: { all: true, branch_ids: [], pickup_store_ids: [] },
            manage: { all: false, branch_ids: [], pickup_store_ids: [] },
          },
        },
        platform_mode: platformMode,
      }
    : photoViewer
      ? {
          staff_user: { ...STAFF[2]!, full_name: "Synthetic Photo Viewer" },
          mfa_required: false,
          mfa_verified: false,
          is_owner: false,
          permitted_sections: ["dashboard", "media"],
          // View only: no manage scope at all.
          permissions: {
            "media.assets": {
              view: { all: true, branch_ids: [], pickup_store_ids: [] },
              manage: { all: false, branch_ids: [], pickup_store_ids: [] },
            },
          },
          platform_mode: platformMode,
        }
      : pickupOnly
        ? {
            staff_user: { ...STAFF[2]!, full_name: "Synthetic Pickup Clerk" },
            mfa_required: false,
            mfa_verified: false,
            is_owner: false,
            permitted_sections: ["dashboard", "rewards_pickup"],
            // Pickup staff at one store (store 1), as the role is meant to be assigned.
            permissions: permissionMap({
              "pickup.fulfill": { all: false, branch_ids: [], pickup_store_ids: [1] },
            }),
            platform_mode: platformMode,
          }
        : {
            staff_user: STAFF[0]!,
            mfa_required: false,
            mfa_verified: true,
            is_owner: true,
            permitted_sections: [
              "dashboard",
              "staff",
              "roles",
              "homepage",
              "site_settings",
              "audit_logs",
              "branches",
              "announcements",
              "inquiries",
              "brands",
              "history",
              "leadership",
              "contact_desks",
              "events",
              "this_week",
              "careers",
              "applications",
              "promotions",
              "rewards_report",
              "rewards_qr",
              "rewards_shop",
              "rewards_pickup",
              "members",
              "messages",
              "media",
              "notifications",
            ],
            permissions: OWNER_PERMISSIONS,
            active_owner_count: 1,
            platform_mode: platformMode,
          };
  // `?welcome=1`: a first visit (slice SI1), with an Owner to ask for help.
  if (params.get("welcome") === "1") {
    Object.assign(me, {
      first_sign_in: true,
      help_contact: { name: "Synthetic Second Owner", email: "second-owner@example.test" },
    });
  }
  // `?gate=denied|mfa|ended`: the sign-in screens, as /admin/me answers them.
  const gateErrors: Record<string, AdminApiError> = {
    denied: new AdminApiError({
      status: 403,
      error: "access_denied",
      code: "staff_not_invited",
      message: "Your account is not authorized for Ambros Staff Admin.",
    }),
    mfa: new AdminApiError({
      status: 403,
      error: "mfa_required",
      code: "staff_mfa_required",
      message: "Two-step sign-in is required for your staff access.",
    }),
    ended: new AdminApiError({
      status: 401,
      error: "unauthorized",
      code: "invalid_staff_token",
      message: "Your sign-in has ended. Sign in again.",
    }),
  };
  const gateError = gateErrors[params.get("gate") ?? ""];
  const desk = createPickupDeskMock({
    staffName: me.staff_user.full_name,
    storeIds: pickupOnly ? [1] : "all",
    bigPickList: params.get("picklist") === "big",
    requests: hooks.pickupRequests,
  });
  const staffList = (): StaffUsersListResponse => ({
    staff_users: STAFF,
    roles: OPTIONS,
    catalog: CATALOG,
    active_owner_count: 1,
    staff_security: {
      require_staff_mfa: false,
      updated_at: null,
      updated_by: null,
      sensitive_permissions: [
        { key: "careers.applications", label: "Applicants", noun: "applicants and résumés" },
        { key: "admin.audit_logs", label: "Activity log", noun: "the activity log" },
      ],
    },
    branches: BRANCHES,
    pickup_stores: [],
  });

  const api: Partial<AdminApiClient> = {
    ...screenReaders(),
    ...createInquiriesMock(hooks.inquiryRequests),
    ...createCareersMock(hooks.careerRequests),
    ...createRewardsReportMock(hooks.reportRequests, params.get("report") === "empty"),
    getMe: async () => {
      if (gateError) throw gateError;
      return me;
    },
    markWelcomeSeen: async () => {
      hooks.welcomeSeen = (hooks.welcomeSeen ?? 0) + 1;
    },
    // Pickup-only staff see only their store's pickups due today.
    ...(pickupOnly
      ? {
          getOverview: async () => ({
            counts: { pickups_today: 2 },
            needs: { pickups_today: 2 },
            ending_soon_days: 7,
            low_stock_at: 5,
          }),
        }
      : {}),
    ...desk,
    ...createRewardItemsMock(),
    ...createMembersMock(),
    ...createDrawingsMock(),
    ...createMessagesMock(),
    ...createMediaMock({
      access: harnessMediaAccess(photoViewer ? "viewer" : "owner"),
      requests: hooks.mediaRequests,
    }),
    // A real network wait, so a reload after list_changed can't hide behind a microtask.
    listLeadershipProfiles: async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { leadership_profiles: [...leaders] };
    },
    // Mirrors the API: the order the screen showed must still be the stored one.
    reorderLeadershipProfiles: async (ids, expectedIds) => {
      hooks.reorderRequests.push({ ids, expectedIds });
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (expectedIds.join() !== leaders.map((l) => l.id).join()) {
        throw new AdminApiError({
          status: 409,
          error: "conflict",
          code: "list_changed",
          message:
            "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
        });
      }
      leaders = ids.map((id) => leaders.find((l) => l.id === id)!);
      return { leadership_profiles: [...leaders] };
    },
    listAuditLogs: async (query) => listActivity(query),
    getSiteSettings: async () => ({ site_settings: readLegal() }),
    updateSiteSettings: async (payload) => {
      const patches = JSON.parse(window.sessionStorage.getItem(LEGAL_PATCHES_KEY) ?? "[]");
      window.sessionStorage.setItem(LEGAL_PATCHES_KEY, JSON.stringify([...patches, payload]));
      const current = readLegal();
      const next: AdminLegalSettings = {
        ...current,
        ...payload,
        ...(payload.age_gate_copy_version !== undefined &&
        payload.age_gate_copy_version !== current.age_gate_copy_version
          ? { age_gate_last_asked_at: "2026-12-10T05:00:00Z" }
          : {}),
      };
      window.sessionStorage.setItem(LEGAL_STORE_KEY, JSON.stringify(next));
      return { site_settings: next };
    },
    subscribeMfaRequired: () => () => {},
    ...createRecipientsMock(platformMode === "preview"),
    // `?alerts=failed`: the Owner's Overview with two alert emails that didn't go out.
    ...(params.get("alerts") === "failed" && !pickupOnly
      ? {
          getOverview: async () => ({
            counts: { new_inquiries: 3, failed_alerts: 2 },
            needs: { new_inquiries: 3 },
            ending_soon_days: 7,
            low_stock_at: 5,
          }),
        }
      : {}),
    // `?overview=failed`: the Overview's numbers don't load (slice O1).
    ...(params.get("overview") === "failed"
      ? {
          getOverview: async () => {
            throw new AdminApiError({
              status: 0,
              error: "unavailable",
              code: "api_unreachable",
              message: "offline",
            });
          },
        }
      : {}),
    listStaffUsers: async () => staffList(),
    listStaffRoles: async () => ({
      staff_roles: ROLES,
      catalog: CATALOG,
      staff_security: { require_staff_mfa: false },
      branches: BRANCHES,
      pickup_stores: [],
    }),
    updateStaffRole: async (id) => ({ staff_role: ROLES.find((r) => r.id === id)! }),
    previewStaffRole: async (id) => ({
      preview: {
        read_only: true,
        role: { id, slug: "x", name: ROLES.find((r) => r.id === id)!.name },
        scope: { kind: "all", branch_id: null, pickup_store_id: null },
        permitted_sections: ["dashboard", "events", "this_week", "promotions"],
        permissions: {},
        mfa_required: false,
        access_summary: SUMMARY,
        dropped_by_scope: [],
      },
    }),
    // Clerk's answer to a mistyped address, as the API relayed it before it mapped the error.
    createStaffUser: async (input) => {
      if (input.email.includes("typo")) {
        throw new AdminApiError({
          status: 502,
          error: "upstream_error",
          code: "clerk_invitation_failed",
          message: "Clerk invitation API rejected request (HTTP 422: is invalid).",
        });
      }
      return { staff_user: STAFF[2]! };
    },
  };
  return api as AdminApiClient;
}
