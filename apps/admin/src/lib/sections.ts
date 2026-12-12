import type { AdminMeResponse, AdminSectionId } from "../types/admin";

/**
 * One name and one line per screen. The sidebar, the screen's header and the Overview tiles all
 * read from here, so a screen is never called two different things.
 */
export interface SectionInfo {
  id: AdminSectionId;
  label: string;
  description: string;
}

export const SECTIONS: Record<AdminSectionId, SectionInfo> = {
  dashboard: { id: "dashboard", label: "Overview", description: "Your tasks, one click each." },
  media: {
    id: "media",
    label: "Photos",
    description: "Add photos, describe them, and see where each one can be used.",
  },
  homepage: {
    id: "homepage",
    label: "Homepage",
    description: "Change the words and photos on the Ambros homepage.",
  },
  brands: {
    id: "brands",
    label: "Brands",
    description: "Add, change or hide the brands on the Ambros website.",
  },
  history: {
    id: "history",
    label: "History",
    description: "The stops on the Ambros history timeline.",
  },
  leadership: {
    id: "leadership",
    label: "Leadership",
    description: "The leaders shown after the founder story on the Ambros website.",
  },
  events: {
    id: "events",
    label: "Community & events",
    description: "Community programs and events shown on the Ambros and Current Guam websites.",
  },
  branches: {
    id: "branches",
    label: "Islands",
    description: "Each island's address, phone and opening hours, and its announcements.",
  },
  announcements: {
    id: "announcements",
    label: "Announcements",
    description: "Notices at the top of the Ambros website, for every island or just one.",
  },
  contact_desks: {
    id: "contact_desks",
    label: "Contact desks",
    description: "Who customers should contact for what, on each island.",
  },
  this_week: {
    id: "this_week",
    label: "This Week",
    description: "Choose which HåfaPass events Current Guam shows this week.",
  },
  promotions: {
    id: "promotions",
    label: "Promotions",
    description: "Deals on the Current Guam Drop tab.",
  },
  rewards_report: {
    id: "rewards_report",
    label: "Rewards report",
    description:
      "How many members you have, how many are active, and the points, scans, pickups and drawings behind them.",
  },
  rewards_qr: {
    id: "rewards_qr",
    label: "QR cards",
    description:
      "Make batches of Rewards QR cards, download their card file once, or void a batch.",
  },
  rewards_shop: {
    id: "rewards_shop",
    label: "Rewards shop",
    description: "Prizes in the rewards shop, the pickup stores and pickups waiting.",
  },
  rewards_pickup: {
    id: "rewards_pickup",
    label: "Rewards pickup",
    description:
      "Look up a pickup by its code or the member's phone, check a photo ID, then hand over the prize.",
  },
  members: {
    id: "members",
    label: "Members",
    description:
      "Look up one Rewards member by phone number, member code or pickup code to see their points and pickups.",
  },
  messages: {
    id: "messages",
    label: "Member emails",
    description:
      "Write an email to Rewards members, choose who gets it, have it approved, then send it.",
  },
  inquiries: {
    id: "inquiries",
    label: "Inquiries",
    description: "Messages customers sent from the website.",
  },
  careers: {
    id: "careers",
    label: "Careers",
    description: "Job posts, applications and application forms.",
  },
  // The applicant alert emails link here; it is the Careers screen on its Applications tab.
  applications: {
    id: "applications",
    label: "Careers",
    description: "Job posts, applications and application forms.",
  },
  staff: { id: "staff", label: "Staff", description: "Invite people and choose what they can do." },
  roles: { id: "roles", label: "Roles", description: "Choose what each role can see and change." },
  notifications: {
    id: "notifications",
    label: "Who gets emails",
    description:
      "Choose who gets an email when a customer sends an inquiry or someone applies for a job.",
  },
  site_settings: {
    id: "site_settings",
    label: "Legal pages",
    description: "The Terms of use, the Privacy policy and the notice for job applicants.",
  },
  audit_logs: {
    id: "audit_logs",
    label: "Activity log",
    description: "See who changed what, and when. Times are Guam time.",
  },
};

/** Screens that aren't built yet: never in the sidebar or on the Overview. (None right now.) */
export const UNBUILT_SECTIONS: ReadonlySet<AdminSectionId> = new Set<AdminSectionId>();

export interface NavGroup {
  /** Null for the ungrouped Overview row at the top. */
  label: string | null;
  /** Settings folds away so daily work stays on top. */
  collapsible?: boolean;
  items: AdminSectionId[];
}

/**
 * The sidebar, top to bottom. Careers is one row: it opens the Careers screen, whose tabs are
 * Jobs, Applications and Form templates. Photos sits under Overview, outside every group: one
 * library feeds both websites (Ambros pages, brands, Current Guam promotions and Rewards), and
 * island managers who only upload their island's photos find it without opening a group.
 */
export const NAV_GROUPS: NavGroup[] = [
  { label: null, items: ["dashboard", "media"] },
  {
    label: "Ambros website",
    items: ["homepage", "brands", "history", "leadership", "events"],
  },
  { label: "Islands & announcements", items: ["branches", "announcements", "contact_desks"] },
  { label: "Current Guam", items: ["this_week", "promotions", "messages"] },
  {
    label: "Rewards",
    items: ["rewards_report", "rewards_qr", "rewards_shop", "rewards_pickup", "members"],
  },
  { label: "Inquiries & careers", items: ["inquiries", "careers"] },
  {
    label: "Settings",
    collapsible: true,
    items: ["staff", "roles", "notifications", "site_settings", "audit_logs"],
  },
];

/** The sidebar row a screen belongs to (Applications lives under Careers). */
export function navItemFor(section: AdminSectionId): AdminSectionId {
  return section === "applications" ? "careers" : section;
}

/** Can this person open this screen? Unbuilt screens never open. */
export function canOpen(me: AdminMeResponse, section: AdminSectionId): boolean {
  if (UNBUILT_SECTIONS.has(section)) return false;
  if (section === "careers") {
    return (
      me.permitted_sections.includes("careers") || me.permitted_sections.includes("applications")
    );
  }
  return me.permitted_sections.includes(section);
}

/** The groups this person sees: only screens they may open, and no empty headings. */
export function visibleNavGroups(me: AdminMeResponse): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((id) => canOpen(me, id)),
  })).filter((group) => group.items.length > 0);
}

/** Where a sidebar row goes: Careers opens Applications for people who only see applicants. */
export function targetFor(me: AdminMeResponse, item: AdminSectionId): AdminSectionId {
  if (item === "careers" && !me.permitted_sections.includes("careers")) return "applications";
  return item;
}
