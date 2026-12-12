import { useCallback, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import { canOpen, targetFor } from "../lib/sections";
import { Button, Card, EmptyState, InlineStatus } from "../ui";
import type { AdminMeResponse, AdminSectionId, OverviewCountKey } from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";

interface Task {
  section: AdminSectionId;
  /** Tells two tiles for one screen apart (defaults to the section). */
  id?: string;
  /** Show the tile only to people who hold every one of these (the API's own rule for its count). */
  requires?: Array<[string, "view" | "manage"]>;
  /** A filter the screen opens with (read once from the address, then dropped). */
  query?: Record<string, string>;
  /** What the tile says when the person can make changes there. */
  title: string;
  /** What it says when they can only look. */
  viewTitle: string;
  hint: string;
  /** Permissions that turn "look" into "change" (any one is enough); none means always "change". */
  manageKeys?: string[];
  /** Show the tile only to people who can at least view one of these (beyond opening the screen). */
  viewKeys?: string[];
  /** The numbers from GET /admin/overview shown on the tile, and their words ("3 new"). */
  count?: CountBadge | CountBadge[];
}

interface CountBadge {
  key: OverviewCountKey;
  words: (n: number) => string;
}

/**
 * One line in "Needs you now" (slice O1): a number from GET /admin/overview's `needs` above 0 (the
 * API counts only work this person can act on, on the islands where they can make changes), the
 * screen that deals with it, and the filter it opens with.
 */
interface Need {
  key: OverviewCountKey;
  section: AdminSectionId;
  query?: Record<string, string>;
  words: (n: number) => string;
  /** Permissions that let someone act on it (any one is enough), checked here too. */
  manageKeys?: string[];
  /** Show only to people who hold every one of these (as for the matching tile). */
  requires?: Array<[string, "view" | "manage"]>;
}

const NEW = (n: number) => `${n} new`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Most urgent first: a member at the counter, then people waiting on a reply, then the site.
// Failed alert emails have their own warning above, so they aren't repeated here.
const NEEDS: Need[] = [
  {
    key: "pickups_today",
    section: "rewards_pickup",
    words: (n) => `${plural(n, "pickup", "pickups")} due today`,
  },
  {
    key: "assigned_to_me",
    section: "inquiries",
    query: { inq_tab: "mine" },
    manageKeys: ["inquiries"],
    words: (n) => `${plural(n, "inquiry", "inquiries")} given to you`,
  },
  {
    key: "new_inquiries",
    section: "inquiries",
    query: { inq_status: "new" },
    manageKeys: ["inquiries"],
    words: (n) => `${plural(n, "new inquiry", "new inquiries")} nobody has picked up`,
  },
  {
    key: "new_applications",
    section: "applications",
    query: { status: "new" },
    manageKeys: ["careers.applications"],
    words: (n) => plural(n, "new job application", "new job applications"),
  },
  {
    key: "photos_to_clear",
    section: "media",
    query: { status: "not_cleared" },
    requires: [
      ["media.rights", "manage"],
      ["media.assets", "view"],
    ],
    // The approval queue (slice M-Rights): the Photos screen's "Waiting for approval" filter.
    words: (n) => `${plural(n, "photo", "photos")} waiting for your approval`,
  },
  {
    key: "events_to_review",
    section: "this_week",
    // The waiting queue, even if This week was last left on Ignored or Added.
    query: { queue: "candidate" },
    words: (n) => `${plural(n, "HåfaPass event", "HåfaPass events")} to review`,
  },
  {
    key: "sold_out_items",
    section: "rewards_shop",
    manageKeys: ["current.rewards_catalog"],
    words: (n) => `${plural(n, "prize", "prizes")} sold out`,
  },
  {
    key: "low_stock_items",
    section: "rewards_shop",
    manageKeys: ["current.rewards_catalog"],
    words: (n) => `${plural(n, "prize", "prizes")} running low`,
  },
  {
    key: "announcements_ending_soon",
    section: "announcements",
    manageKeys: ["ambros.announcements"],
    words: (n) => `${plural(n, "announcement", "announcements")} ending within a week`,
  },
  {
    key: "stale_invites",
    section: "staff",
    words: (n) => `${plural(n, "invited person hasn't", "invited people haven't")} signed in yet`,
  },
];

// Most-used first. Settings tasks sit in their own smaller list below.
const TASKS: Task[] = [
  {
    section: "announcements",
    title: "Post an announcement",
    viewTitle: "See announcements",
    hint: "A notice at the top of the website, for every island or one island.",
    manageKeys: ["ambros.announcements"],
    count: { key: "announcements_ending_soon", words: (n) => `${n} ending within a week` },
  },
  {
    section: "inquiries",
    title: "Check new inquiries",
    viewTitle: "Check new inquiries",
    hint: "Messages customers sent from the website.",
    count: [
      { key: "new_inquiries", words: NEW },
      { key: "assigned_to_me", words: (n) => `${n} yours` },
    ],
    // Opens the list on New, the inquiries the count is about.
    query: { inq_status: "new" },
  },
  {
    section: "careers",
    title: "Add a job",
    viewTitle: "See job posts and forms",
    hint: "Post an opening on the Careers page.",
    manageKeys: ["careers.jobs"],
    // Applicant-only staff open Careers too; they get the Applications tile instead.
    viewKeys: ["careers.jobs", "careers.templates"],
  },
  {
    section: "applications",
    title: "Review applications",
    viewTitle: "Review applications",
    hint: "People who applied for a job.",
    count: { key: "new_applications", words: NEW },
    // Opens the list on New, the applications the count is about.
    query: { status: "new" },
  },
  {
    // Library staff and anyone who can upload into a section's photo spot (island managers too).
    section: "media",
    title: "Add a photo",
    viewTitle: "See photos",
    hint: "Upload a photo, describe it, and see where it can be used.",
    manageKeys: [
      "media.assets",
      "ambros.homepage",
      "ambros.leadership",
      "ambros.history",
      "ambros.community",
      "ambros.events",
      "current.events",
      "ambros.branches",
      "ambros.brands",
      "current.promotions",
      "current.rewards_catalog",
    ],
  },
  {
    // The Owner and marketing leads: photos waiting for their approval (slice M-Rights).
    id: "photos_to_clear",
    section: "media",
    title: "Approve photos for the live site",
    viewTitle: "Approve photos for the live site",
    hint: "Check who owns new photos so they can show on the live site.",
    requires: [
      ["media.rights", "manage"],
      ["media.assets", "view"],
    ],
    count: { key: "photos_to_clear", words: (n) => `${n} waiting` },
    query: { status: "not_cleared" },
  },
  {
    section: "homepage",
    title: "Edit the homepage",
    viewTitle: "See the homepage settings",
    hint: "The words and photos on the Ambros homepage.",
    manageKeys: ["ambros.homepage"],
  },
  {
    section: "promotions",
    title: "Post a promotion",
    viewTitle: "See promotions",
    hint: "Deals on the Current Guam Drop tab.",
    manageKeys: ["current.promotions"],
  },
  {
    section: "messages",
    title: "Email Rewards members",
    viewTitle: "See member emails",
    hint: "Write an email, have it approved, and send it to members who said yes.",
    manageKeys: ["current.campaigns"],
  },
  {
    section: "this_week",
    title: "Pick this week's events",
    viewTitle: "See this week's events",
    hint: "Choose which HåfaPass events Current Guam shows.",
    manageKeys: ["current.events"],
    count: { key: "events_to_review", words: (n) => `${n} to review` },
    // Opens on the waiting queue, the events the count is about.
    query: { queue: "candidate" },
  },
  {
    section: "events",
    title: "Add an event or community program",
    viewTitle: "See events and community programs",
    hint: "Shown on the Ambros and Current Guam websites.",
    manageKeys: ["ambros.events", "current.events", "ambros.community"],
  },
  {
    section: "brands",
    title: "Add or change a brand",
    viewTitle: "See brands",
    hint: "The brands on the Ambros website.",
    manageKeys: ["ambros.brands"],
  },
  {
    section: "branches",
    title: "Change island hours or details",
    viewTitle: "See island details",
    hint: "Address, phone and opening hours for each island.",
    manageKeys: ["ambros.branches"],
  },
  {
    // Slice TB-dash: "How many members do we have?" Numbers only, never a member.
    section: "rewards_report",
    title: "See the Rewards report",
    viewTitle: "See the Rewards report",
    hint: "How many members, points, scans and pickups, this week and lately.",
  },
  {
    // The store counter's one job. Pickup-only staff see just this tile.
    section: "rewards_pickup",
    title: "Look up a pickup",
    viewTitle: "Look up a pickup",
    hint: "Find a member's pickup, check their photo ID and hand over the prize.",
    manageKeys: ["pickup.fulfill"],
    count: { key: "pickups_today", words: (n) => `${n} due today` },
  },
  {
    // Slice M1: one member's points and pickups, after they call or walk in.
    section: "members",
    title: "Look up a member",
    viewTitle: "Look up a member",
    hint: "Their points and pickups, by phone number, member code or pickup code.",
  },
  {
    section: "rewards_qr",
    title: "Print QR cards",
    viewTitle: "See QR cards",
    hint: "Sheets of rewards cards for one brand.",
    manageKeys: ["current.qr_batches"],
  },
  {
    section: "rewards_shop",
    title: "Update the rewards shop",
    viewTitle: "See the rewards shop",
    hint: "Prizes, pickup stores and pickups waiting.",
    manageKeys: ["current.rewards_catalog", "current.redemptions"],
    count: [
      { key: "sold_out_items", words: (n) => `${n} sold out` },
      { key: "low_stock_items", words: (n) => `${n} running low` },
    ],
  },
  {
    section: "contact_desks",
    title: "Update a contact desk",
    viewTitle: "See contact desks",
    hint: "Who customers should contact for what.",
    manageKeys: ["ambros.contact_desks"],
  },
  {
    section: "leadership",
    title: "Update leadership",
    viewTitle: "See leadership",
    hint: "The leaders shown on the Ambros website.",
    manageKeys: ["ambros.leadership"],
  },
  {
    section: "history",
    title: "Edit the history timeline",
    viewTitle: "See the history timeline",
    hint: "The stops on the Ambros history page.",
    manageKeys: ["ambros.history"],
  },
];

const SETTINGS_TASKS: Task[] = [
  {
    section: "staff",
    title: "Invite someone",
    viewTitle: "Invite someone",
    hint: "Add a staff member and choose what they can do.",
    count: { key: "stale_invites", words: (n) => `${n} not signed in yet` },
  },
  {
    section: "roles",
    title: "Change what a role can do",
    viewTitle: "Change what a role can do",
    hint: "Each role is a checklist of what people can see and change.",
  },
  {
    section: "notifications",
    title: "Choose who gets emails",
    viewTitle: "Choose who gets emails",
    hint: "Who is emailed about new inquiries and job applications.",
    count: { key: "failed_alerts", words: (n) => `${n} didn't send` },
  },
  {
    section: "site_settings",
    title: "Edit the legal pages",
    viewTitle: "Read the legal pages",
    hint: "Terms of use, privacy policy and the applicant notice.",
    manageKeys: ["admin.site_settings"],
  },
  {
    section: "audit_logs",
    title: "See recent changes",
    viewTitle: "See recent changes",
    hint: "Who changed what, and when.",
  },
];

function tasksFor(me: AdminMeResponse, list: Task[]): Task[] {
  return list.filter((task) => {
    // Applications sits under Careers; its tile shows for anyone who can see applicants.
    if (task.section === "applications") return me.permitted_sections.includes("applications");
    if (task.viewKeys && !task.viewKeys.some((key) => canAny(me, key, "view"))) return false;
    if (task.requires && !task.requires.every(([key, level]) => canAny(me, key, level))) {
      return false;
    }
    return canOpen(me, task.section);
  });
}

type Counts = Partial<Record<OverviewCountKey, number>>;
type CountsStatus = "loading" | "ready" | "failed";

/**
 * The tiles' numbers and the "Needs you now" numbers, from one request that returns only the
 * counts this person may see (`counts`) and may act on (`needs`).
 */
function useCounts(api: AdminApiClient | undefined): {
  counts: Counts;
  needs: Counts;
  status: CountsStatus;
  reload: () => void;
} {
  const [counts, setCounts] = useState<Counts>({});
  const [needs, setNeeds] = useState<Counts>({});
  const [status, setStatus] = useState<CountsStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!api?.getOverview) return undefined;
    let live = true;
    setStatus("loading");
    api
      .getOverview()
      .then((res) => {
        if (!live) return;
        setCounts(res?.counts ?? {});
        setNeeds(res?.needs ?? {});
        setStatus("ready");
      })
      // The tiles still work without numbers, but staff are told the numbers are missing, so
      // no number never reads as "nothing new".
      .catch(() => {
        if (live) setStatus("failed");
      });
    return () => {
      live = false;
    };
  }, [api, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { counts, needs, status, reload };
}

function roleSummary(me: AdminMeResponse): string {
  const names = Array.from(new Set(me.staff_user.roles.map((r) => r.role_name).filter(Boolean)));
  return names.join(", ");
}

function canChange(me: AdminMeResponse, manageKeys: string[] | undefined): boolean {
  return !manageKeys || manageKeys.some((key) => canAny(me, key, "manage"));
}

/** The "Needs you now" lines this person can act on, most urgent first. */
function needsFor(me: AdminMeResponse, needs: Counts): Need[] {
  return NEEDS.filter((need) => {
    const n = needs[need.key];
    if (n === undefined || n <= 0) return false;
    if (!canOpen(me, need.section)) return false;
    if (need.requires && !need.requires.every(([key, level]) => canAny(me, key, level))) {
      return false;
    }
    return canChange(me, need.manageKeys);
  });
}

// "Got it" on the welcome card holds for the rest of the visit, across screens, even if telling the
// server (which keeps it for good) didn't go through.
const WELCOME_KEY = "ambros-admin-welcome-dismissed";

function welcomeDismissed(staffId: number): boolean {
  try {
    return window.sessionStorage.getItem(WELCOME_KEY) === String(staffId);
  } catch {
    return false;
  }
}

function dismissWelcome(staffId: number) {
  try {
    window.sessionStorage.setItem(WELCOME_KEY, String(staffId));
  } catch {
    // Private browsing: the card just closes for now.
  }
}

interface SectionOverviewViewProps {
  me: AdminMeResponse;
  api?: AdminApiClient;
  onNavigate: (section: AdminSectionId) => void;
}

/** "What do you want to do?": one tile per task this person can do, each one click away. */
export function SectionOverviewView({ me, api, onNavigate }: SectionOverviewViewProps) {
  const { counts, needs: needCounts, status, reload } = useCounts(api);
  const tasks = tasksFor(me, TASKS);
  const settings = tasksFor(me, SETTINGS_TASKS);
  const roles = roleSummary(me);
  const failedAlerts = counts.failed_alerts ?? 0;
  const needs = needsFor(me, needCounts);
  // Only people with a count-bearing tile hear that nothing is waiting.
  const hasCounts = [...tasks, ...settings].some((task) => task.count);
  const [welcomeOpen, setWelcomeOpen] = useState(
    () => me.first_sign_in === true && !welcomeDismissed(me.staff_user.id),
  );

  function open(section: AdminSectionId, query?: Record<string, string>) {
    onNavigate(targetFor(me, section));
    // The new screen's own history entry carries its starting filter.
    if (query && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value));
      window.history.replaceState(window.history.state, "", url);
    }
  }

  function titleOf(task: Task): string {
    return canChange(me, task.manageKeys) ? task.title : task.viewTitle;
  }

  function tile(task: Task) {
    const badges = (task.count ? (Array.isArray(task.count) ? task.count : [task.count]) : [])
      .map((badge) => ({ ...badge, n: counts[badge.key] ?? 0 }))
      .filter((badge) => badge.n > 0);
    const id = task.id ?? task.section;
    return (
      <li key={id}>
        <button
          type="button"
          data-task={id}
          onClick={() => open(task.section, task.query)}
          className="group flex h-full min-h-16 w-full items-center gap-3 rounded-xl border border-hairline bg-white px-4 py-3 text-left hover:border-neutral-400 hover:bg-neutral-50 transition-colors duration-150 motion-reduce:transition-none"
        >
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold text-neutral-950">{titleOf(task)}</span>
              {badges.map((badge, idx) => (
                <span
                  key={badge.key}
                  // The first badge shown keeps the tile's own test id.
                  data-testid={idx === 0 ? `${id}-count` : `${id}-${badge.key}-count`}
                  className="inline-flex items-center rounded-full bg-brand px-2 py-0.5 text-xs font-bold text-white"
                >
                  {badge.words(badge.n)}
                </span>
              ))}
            </span>
            <span className="mt-0.5 block text-sm text-neutral-600">{task.hint}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-neutral-400" aria-hidden="true" />
        </button>
      </li>
    );
  }

  const firstName = me.staff_user.full_name.trim().split(/\s+/)[0] || me.staff_user.full_name;
  const firstTasks = [...tasks, ...settings].slice(0, 3);

  return (
    <section className="space-y-6">
      <ScreenHeader section="dashboard" />
      <p className="text-[15px] text-neutral-700" data-testid="signed-in-as">
        You&apos;re signed in as {me.staff_user.full_name}
        {roles ? ` (${roles})` : ""}.
      </p>

      {welcomeOpen && (
        <Card data-testid="welcome-card">
          <div className="space-y-3">
            <h2 className="text-lg font-bold text-neutral-950">Welcome, {firstName}</h2>
            <p className="text-[15px] text-neutral-700">
              This is the Ambros staff admin. You only see the screens your role needs.
              {firstTasks.length > 0 ? " Here's what you can do:" : ""}
            </p>
            {firstTasks.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-[15px] text-neutral-800">
                {firstTasks.map((task) => (
                  <li key={task.id ?? task.section}>{titleOf(task)}</li>
                ))}
              </ul>
            )}
            <p className="text-[15px] text-neutral-700">
              Tap a tile below to start. The menu has the same screens.
              {me.help_contact ? ` Questions? Ask ${me.help_contact.name}.` : ""}
            </p>
            <Button
              variant="primary"
              onClick={() => {
                dismissWelcome(me.staff_user.id);
                setWelcomeOpen(false);
                // The card comes back next visit if this doesn't reach the server; nothing to show.
                void api?.markWelcomeSeen?.().catch(() => {});
              }}
            >
              Got it
            </Button>
          </div>
        </Card>
      )}

      {status === "failed" && (
        <InlineStatus
          tone="warning"
          data-testid="counts-failed"
          action={<Button onClick={reload}>Try again</Button>}
        >
          We couldn&apos;t load today&apos;s numbers, so the tiles below show none. Try again, or
          refresh the page.
        </InlineStatus>
      )}

      {failedAlerts > 0 && canOpen(me, "notifications") && (
        <InlineStatus
          tone="warning"
          data-testid="failed-alerts-warning"
          action={<Button onClick={() => onNavigate("notifications")}>See what happened</Button>}
        >
          {failedAlerts === 1
            ? "1 alert email didn't go out this week, so someone may not know about a new inquiry, an inquiry given to them, or a job application."
            : `${failedAlerts} alert emails didn't go out this week, so some people may not know about new inquiries, inquiries given to them, or job applications.`}
        </InlineStatus>
      )}

      {needs.length > 0 ? (
        <div className="space-y-3" data-testid="needs-you-now">
          <h2 className="text-lg font-bold text-neutral-950">Needs you now</h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {needs.map((need) => (
              <li key={need.key}>
                <button
                  type="button"
                  data-need={need.key}
                  onClick={() => open(need.section, need.query)}
                  className="flex h-full min-h-14 w-full items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-left text-base font-semibold text-neutral-950 hover:border-amber-400 hover:bg-amber-100 transition-colors duration-150 motion-reduce:transition-none"
                >
                  <span className="min-w-0 flex-1">{need.words(needCounts[need.key] ?? 0)}</span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-neutral-500" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        status === "ready" &&
        hasCounts && (
          <p className="text-[15px] text-neutral-700" data-testid="nothing-waiting">
            Nothing is waiting on you right now.
          </p>
        )
      )}

      {tasks.length === 0 && settings.length === 0 ? (
        <Card>
          <EmptyState>
            <strong className="block text-base text-neutral-950">Nothing to do here yet.</strong>
            Your role doesn&apos;t include any screens yet. Ask an Owner.
          </EmptyState>
        </Card>
      ) : (
        <>
          {tasks.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-neutral-950">What do you want to do?</h2>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="task-tiles">
                {tasks.map(tile)}
              </ul>
            </div>
          )}
          {settings.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-neutral-950">Settings</h2>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="settings-tiles">
                {settings.map(tile)}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
