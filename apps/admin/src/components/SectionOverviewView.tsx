import { useEffect, useState } from "react";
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
  /** The number from GET /admin/overview shown on the tile, and its words ("3 new"). */
  count?: { key: OverviewCountKey; words: (n: number) => string };
}

const NEW = (n: number) => `${n} new`;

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
    count: { key: "new_inquiries", words: NEW },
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
    // The Owner and marketing leads: photos waiting for someone to check who owns them.
    id: "photos_to_clear",
    section: "media",
    title: "Clear photos for the live site",
    viewTitle: "Clear photos for the live site",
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
    section: "this_week",
    title: "Pick this week's events",
    viewTitle: "See this week's events",
    hint: "Choose which HåfaPass events Current Guam shows.",
    manageKeys: ["current.events"],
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
    count: { key: "low_stock_items", words: (n) => `${n} running low` },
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

/** The tiles' numbers, from one request that returns only the counts this person may see. */
function useCounts(api: AdminApiClient | undefined): Counts {
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    if (!api?.getOverview) return undefined;
    let live = true;
    api
      .getOverview()
      .then((res) => {
        if (live && res?.counts) setCounts(res.counts);
      })
      // The tiles still work without numbers.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [api]);
  return counts;
}

function roleSummary(me: AdminMeResponse): string {
  const names = Array.from(new Set(me.staff_user.roles.map((r) => r.role_name).filter(Boolean)));
  return names.join(", ");
}

interface SectionOverviewViewProps {
  me: AdminMeResponse;
  api?: AdminApiClient;
  onNavigate: (section: AdminSectionId) => void;
}

/** "What do you want to do?": one tile per task this person can do, each one click away. */
export function SectionOverviewView({ me, api, onNavigate }: SectionOverviewViewProps) {
  const counts = useCounts(api);
  const tasks = tasksFor(me, TASKS);
  const settings = tasksFor(me, SETTINGS_TASKS);
  const roles = roleSummary(me);
  const failedAlerts = counts.failed_alerts ?? 0;

  function tile(task: Task) {
    const canChange = !task.manageKeys || task.manageKeys.some((key) => canAny(me, key, "manage"));
    const title = canChange ? task.title : task.viewTitle;
    const count = task.count ? counts[task.count.key] : undefined;
    const id = task.id ?? task.section;
    return (
      <li key={id}>
        <button
          type="button"
          data-task={id}
          onClick={() => {
            onNavigate(targetFor(me, task.section));
            // The new screen's own history entry carries its starting filter.
            if (task.query && typeof window !== "undefined") {
              const url = new URL(window.location.href);
              Object.entries(task.query).forEach(([key, value]) =>
                url.searchParams.set(key, value),
              );
              window.history.replaceState(window.history.state, "", url);
            }
          }}
          className="group flex h-full min-h-16 w-full items-center gap-3 rounded-xl border border-hairline bg-white px-4 py-3 text-left hover:border-neutral-400 hover:bg-neutral-50 transition-colors duration-150 motion-reduce:transition-none"
        >
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold text-neutral-950">{title}</span>
              {task.count && count !== undefined && count > 0 && (
                <span
                  data-testid={`${id}-count`}
                  className="inline-flex items-center rounded-full bg-brand px-2 py-0.5 text-xs font-bold text-white"
                >
                  {task.count.words(count)}
                </span>
              )}
            </span>
            <span className="mt-0.5 block text-sm text-neutral-600">{task.hint}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-neutral-400" aria-hidden="true" />
        </button>
      </li>
    );
  }

  return (
    <section className="space-y-6">
      <ScreenHeader section="dashboard" />
      <p className="text-[15px] text-neutral-700" data-testid="signed-in-as">
        You&apos;re signed in as {me.staff_user.full_name}
        {roles ? ` (${roles})` : ""}.
      </p>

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

      {tasks.length === 0 && settings.length === 0 ? (
        <Card>
          <EmptyState>
            <strong className="block text-base text-neutral-950">Nothing to do here yet.</strong>
            The screen for your work isn&apos;t ready yet. If you think you should see something
            here, ask an Owner.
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
