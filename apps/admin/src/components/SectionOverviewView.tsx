import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import { canOpen } from "../lib/sections";
import { Card, EmptyState } from "../ui";
import type { AdminMeResponse, AdminSectionId } from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";

interface Task {
  section: AdminSectionId;
  /** What the tile says when the person can make changes there. */
  title: string;
  /** What it says when they can only look. */
  viewTitle: string;
  hint: string;
  /** The permission that turns "look" into "change"; none means the screen is always "change". */
  manageKey?: string;
  count?: "inquiries" | "applications";
}

// Most-used first. Settings tasks sit in their own smaller list below.
const TASKS: Task[] = [
  {
    section: "announcements",
    title: "Post an announcement",
    viewTitle: "See announcements",
    hint: "A notice at the top of the website, for every island or one island.",
    manageKey: "ambros.announcements",
  },
  {
    section: "inquiries",
    title: "Check new inquiries",
    viewTitle: "Check new inquiries",
    hint: "Messages customers sent from the website.",
    count: "inquiries",
  },
  {
    section: "careers",
    title: "Add a job",
    viewTitle: "See job posts",
    hint: "Post an opening on the Careers page.",
    manageKey: "careers.jobs",
  },
  {
    section: "applications",
    title: "Review applications",
    viewTitle: "Review applications",
    hint: "People who applied for a job.",
    count: "applications",
  },
  {
    section: "homepage",
    title: "Edit the homepage",
    viewTitle: "See the homepage settings",
    hint: "The words and photos on the Ambros homepage.",
    manageKey: "ambros.homepage",
  },
  {
    section: "promotions",
    title: "Post a promotion",
    viewTitle: "See promotions",
    hint: "Deals and drops in the Current Guam app.",
    manageKey: "current.promotions",
  },
  {
    section: "this_week",
    title: "Pick this week's events",
    viewTitle: "See this week's events",
    hint: "Choose which HåfaPass events Current Guam shows.",
    manageKey: "current.events",
  },
  {
    section: "events",
    title: "Add an event or community program",
    viewTitle: "See events and community programs",
    hint: "Shown on the Ambros and Current Guam websites.",
  },
  {
    section: "brands",
    title: "Add or change a brand",
    viewTitle: "See brands",
    hint: "The brands on the Ambros website.",
    manageKey: "ambros.brands",
  },
  {
    section: "branches",
    title: "Change island hours or details",
    viewTitle: "See island details",
    hint: "Address, phone and opening hours for each island.",
    manageKey: "ambros.branches",
  },
  {
    section: "rewards_qr",
    title: "Print QR cards",
    viewTitle: "See QR cards",
    hint: "Sheets of rewards cards for one brand.",
    manageKey: "current.qr_batches",
  },
  {
    section: "rewards_shop",
    title: "Update the rewards shop",
    viewTitle: "See the rewards shop",
    hint: "Prizes, pickup stores and pickups waiting.",
  },
  {
    section: "contact_desks",
    title: "Update a contact desk",
    viewTitle: "See contact desks",
    hint: "Who customers should contact for what.",
    manageKey: "ambros.contact_desks",
  },
  {
    section: "leadership",
    title: "Update leadership",
    viewTitle: "See leadership",
    hint: "The leaders shown on the Ambros website.",
    manageKey: "ambros.leadership",
  },
  {
    section: "history",
    title: "Edit the history timeline",
    viewTitle: "See the history timeline",
    hint: "The stops on the Ambros history page.",
    manageKey: "ambros.history",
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
    section: "site_settings",
    title: "Edit the legal pages",
    viewTitle: "Read the legal pages",
    hint: "Terms of use, privacy policy and the applicant notice.",
    manageKey: "admin.site_settings",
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
    return canOpen(me, task.section);
  });
}

type Counts = Partial<Record<"inquiries" | "applications", number>>;

/** New inquiries and new applications, from list endpoints that already return totals. */
function useCounts(api: AdminApiClient | undefined, me: AdminMeResponse): Counts {
  const [counts, setCounts] = useState<Counts>({});
  const wantsInquiries = me.permitted_sections.includes("inquiries");
  const wantsApplications = me.permitted_sections.includes("applications");
  useEffect(() => {
    if (!api) return undefined;
    let live = true;
    if (wantsInquiries && api.listInquiries) {
      api
        .listInquiries({ status: "new", per_page: 1 })
        .then((res) => {
          if (live && typeof res?.counts?.new === "number") {
            setCounts((prev) => ({ ...prev, inquiries: res.counts.new }));
          }
        })
        .catch(() => {});
    }
    if (wantsApplications && api.listJobApplications) {
      api
        .listJobApplications({ status: "new", perPage: 1 })
        .then((res) => {
          if (live && typeof res?.meta?.total_count === "number") {
            setCounts((prev) => ({ ...prev, applications: res.meta!.total_count }));
          }
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [api, wantsInquiries, wantsApplications]);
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
  const counts = useCounts(api, me);
  const tasks = tasksFor(me, TASKS);
  const settings = tasksFor(me, SETTINGS_TASKS);
  const roles = roleSummary(me);

  function tile(task: Task) {
    const canChange = !task.manageKey || canAny(me, task.manageKey, "manage");
    const title = canChange ? task.title : task.viewTitle;
    const count = task.count ? counts[task.count] : undefined;
    return (
      <li key={task.section}>
        <button
          type="button"
          data-task={task.section}
          onClick={() => onNavigate(task.section)}
          className="group flex h-full min-h-16 w-full items-center gap-3 rounded-xl border border-hairline bg-white px-4 py-3 text-left hover:border-neutral-400 hover:bg-neutral-50 transition-colors duration-150 motion-reduce:transition-none"
        >
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold text-neutral-950">{title}</span>
              {count !== undefined && count > 0 && (
                <span
                  data-testid={`${task.count}-count`}
                  className="inline-flex items-center rounded-full bg-brand px-2 py-0.5 text-xs font-bold text-white"
                >
                  {count} new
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
