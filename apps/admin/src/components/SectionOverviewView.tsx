import { ShieldCheck } from "lucide-react";
import type { AdminMeResponse, AdminSectionId } from "../types/admin";
import { assignmentLabel } from "../lib/permissions";

interface SectionOverviewViewProps {
  me: AdminMeResponse;
  section: AdminSectionId;
  onNavigate?: (section: AdminSectionId) => void;
}

const SECTION_DESCRIPTIONS: Record<AdminSectionId, { title: string; summary: string }> = {
  dashboard: {
    title: "Staff Administration Overview",
    summary:
      "Your workspace displays only the modules authorized for your assigned roles and territory scopes.",
  },
  staff: {
    title: "Staff",
    summary: "Invite staff, give them roles for everything, one island or one store.",
  },
  roles: {
    title: "Roles",
    summary: "Choose what each role can see and change, area by area.",
  },
  homepage: {
    title: "Homepage",
    summary: "Edit the Ambros homepage hero, mosaic, photos and footer copy.",
  },
  site_settings: {
    title: "Legal pages",
    summary: "Edit the Terms of use, the Privacy policy and the applicant privacy notice.",
  },
  audit_logs: {
    title: "Audit Logs",
    summary: "Review append-only security and compliance activity.",
  },
  branches: {
    title: "Island Companies",
    summary: "Manage island hub profiles, operating hours, and territory announcements.",
  },
  announcements: {
    title: "Announcements",
    summary: "Publish and schedule live global or island-specific service announcements.",
  },
  inquiries: {
    title: "Routed Inquiries",
    summary:
      "Review and update wholesale, bulk event, sponsorship, brand partner, and island desk inquiries.",
  },
  brands: {
    title: "Brand Portfolio",
    summary: "Brand catalog, division listings and the text-only tobacco directory.",
  },
  history: {
    title: "History Timeline",
    summary:
      "Manage the Heritage Road Timeline stops for Guam, Saipan, Palau and American Samoa shown on the Ambros Inc. flagship site.",
  },
  leadership: {
    title: "Leadership Today",
    summary: "Manage the leadership row after the founder story (open-safe portraits only).",
  },
  contact_desks: {
    title: "Who to Contact for What",
    summary: "Manage the role-based contact desks shown on /contact and the /brands divisions.",
  },
  events: {
    title: "Events & HåfaPass Curation",
    summary: "Event curation and partner link management ship in upcoming Phase 1–2 modules.",
  },
  careers: {
    title: "Careers & Job Postings",
    summary:
      "Manage open roles at all four island companies, configurable screening templates, and downloadable PDF applications.",
  },
  applications: {
    title: "Applicant Inbox",
    summary:
      "Review encrypted employment applications, preserved screening answers, and legal holds.",
  },
  this_week: {
    title: "This Week on Guam",
    summary: "Promote or ignore polled HåfaPass events and see ticket and golf link taps.",
  },
  promotions: {
    title: "Current Guam Promotions",
    summary: "Publish multi-brand promotions to the Current Guam Drop tab.",
  },
  rewards_qr: {
    title: "Current Guam QR Batches",
    summary: "Create printable Rewards QR card sheets and void batches.",
  },
  rewards_shop: {
    title: "Current Guam Rewards Shop",
    summary: "Manage the merch and raffle catalog, the pickup stores, and pending pickups.",
  },
  rewards_pickup: {
    title: "Rewards Pickup Fulfillment",
    summary: "21+ ID check confirmation code lookup and fulfillment ship in Phase 2.",
  },
};

export function SectionOverviewView({ me, section, onNavigate }: SectionOverviewViewProps) {
  const copy = SECTION_DESCRIPTIONS[section];

  return (
    <section className="space-y-6">
      <div
        className="rounded-xl border p-6 space-y-4"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">{copy.title}</h2>
          <p className="text-sm text-neutral-600">{copy.summary}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 pt-2">
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Active Role Assignments
            </p>
            <div className="flex flex-wrap gap-1.5">
              {me.staff_user.roles.map((r, idx) => (
                <span
                  key={`${r.role_slug}-${r.branch_id ?? "all"}-${r.pickup_store_id ?? "all"}-${idx}`}
                  className="inline-flex rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900"
                >
                  {assignmentLabel(r)}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Session Security
            </p>
            <p className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-900">
              <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              {me.mfa_required
                ? me.mfa_verified
                  ? "Two-step sign-in verified"
                  : "Two-step sign-in required"
                : "Standard staff session active"}
            </p>
          </div>
        </div>

        {section === "dashboard" && me.permitted_sections.includes("staff") && onNavigate && (
          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate("staff")}
              className="min-h-10 rounded-lg px-4 py-2 text-sm font-semibold text-white"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              Manage Staff &amp; Roles
            </button>
            <button
              type="button"
              onClick={() => onNavigate("audit_logs")}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              View Audit Logs
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
