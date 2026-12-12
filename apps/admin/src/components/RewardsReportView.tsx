import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Download, RefreshCw, Users } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { downloadBlob } from "../lib/download";
import { formatPoints } from "../lib/members";
import { guamDay, guamShortDate, guamTime } from "../lib/rewardPickups";
import type {
  AdminRewardsReport,
  AdminRewardsReportBatch,
  AdminRewardsReportDrawing,
  AdminRewardsReportPromotion,
} from "../types/admin";
import { Badge, Button, Card, EmptyState, InlineStatus, Section, StatusSlot, Toggle } from "../ui";
import { ScreenHeader } from "./ScreenHeader";

/**
 * The Rewards report (slice TB-dash): the numbers the family asks about first, "How many members
 * do we have?". Counts and totals only, never a member. Every number is real: nothing happened
 * shows as 0, with a plain line saying so. Owners (and anyone they give "Download the list of
 * all Rewards members" to) can also download the member list here.
 */

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

const BATCH_STATUS: Record<
  AdminRewardsReportBatch["status"],
  { label: string; tone: "success" | "neutral" | "danger" }
> = {
  live: { label: "Can be scanned", tone: "success" },
  expired: { label: "Expired", tone: "neutral" },
  voided: { label: "Voided", tone: "danger" },
};

const PROMOTION_STATUS: Record<
  AdminRewardsReportPromotion["status"],
  { label: string; tone: "success" | "neutral" | "warning" }
> = {
  running: { label: "Running", tone: "success" },
  upcoming: { label: "Starts later", tone: "warning" },
  ended: { label: "Ended", tone: "neutral" },
  hidden: { label: "Hidden", tone: "neutral" },
};

const DRAWING_STATUS: Record<
  AdminRewardsReportDrawing["status"],
  { label: string; tone: "success" | "neutral" | "warning" | "danger" }
> = {
  open: { label: "Taking entries", tone: "success" },
  waiting_to_draw: { label: "Waiting to be drawn", tone: "warning" },
  hidden: { label: "Hidden", tone: "neutral" },
  drawn: { label: "Winners drawn", tone: "neutral" },
  called_off: { label: "Called off", tone: "danger" },
};

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Card className="space-y-1 p-4 sm:p-5">
      <p className="text-sm font-semibold text-neutral-700">{label}</p>
      <p className="text-3xl font-bold tabular-nums text-neutral-950">{value}</p>
      {note && <p className="text-sm text-neutral-600">{note}</p>}
    </Card>
  );
}

/** One line of a list: a name on the left, the numbers on the right, wrapping on a phone. */
function Row({
  title,
  detail,
  badge,
  numbers,
}: {
  title: string;
  detail?: string;
  badge?: ReactNode;
  numbers: string;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3">
      <div className="min-w-0 space-y-1">
        <p className="break-words font-semibold text-neutral-900">{title}</p>
        {(detail || badge) && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-600">
            {badge}
            {detail && <span>{detail}</span>}
          </div>
        )}
      </div>
      <p className="text-right text-[15px] font-semibold tabular-nums text-neutral-900">
        {numbers}
      </p>
    </li>
  );
}

function MemberDownload({ api }: { api: AdminApiClient }) {
  const [wholeNumbers, setWholeNumbers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const file = await api.exportMembers({ wholePhoneNumbers: wholeNumbers });
      downloadBlob(file.blob, file.filename);
      setNotice(
        wholeNumbers
          ? "The member list is downloading, with whole phone numbers. Keep the file somewhere safe and delete it when you're done."
          : "The member list is downloading. Phone numbers show the last 4 digits only.",
      );
    } catch (err) {
      setError(message(err, "We couldn't make the member list. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      id="member-download"
      title="Download the member list"
      description="A spreadsheet with one line per member: member code, phone, whether their email is confirmed, whether they said yes to texts and emails, points, the day they joined and their last scan or redemption. No birth dates. Each download is written to the Activity log."
      footer={
        // The message goes under the button, in room kept for it, so the button never moves (UI-07).
        <div className="w-full space-y-3">
          <Button
            icon={<Download />}
            onClick={download}
            loading={busy}
            loadingLabel="Making the list…"
          >
            Download the member list
          </Button>
          <StatusSlot>
            {error && <InlineStatus tone="error">{error}</InlineStatus>}
            {notice && <InlineStatus tone="success">{notice}</InlineStatus>}
          </StatusSlot>
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hairline px-4 py-3">
        <div className="min-w-0 space-y-1">
          <p id="whole-numbers-label" className="font-semibold text-neutral-900">
            Include whole phone numbers
          </p>
          <p id="whole-numbers-help" className="text-sm text-neutral-600">
            Only if you need to call or text members. Otherwise the list shows the last 4 digits.
          </p>
        </div>
        <Toggle
          checked={wholeNumbers}
          onChange={setWholeNumbers}
          labelledBy="whole-numbers-label"
          describedBy="whole-numbers-help"
          onText="Yes"
          offText="No"
        />
      </div>
    </Section>
  );
}

export function RewardsReportView({ api }: { api: AdminApiClient }) {
  const [report, setReport] = useState<AdminRewardsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await api.getRewardsReport());
    } catch (err) {
      setError(message(err, "We couldn't load the Rewards report. Try again."));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = (
    <Button
      variant="secondary"
      icon={<RefreshCw />}
      onClick={() => void load()}
      loading={loading && report !== null}
      loadingLabel="Refreshing…"
    >
      Refresh
    </Button>
  );

  if (!report) {
    return (
      <div className="space-y-6">
        <ScreenHeader section="rewards_report" />
        {error ? (
          <InlineStatus
            tone="error"
            action={
              <Button variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            }
          >
            {error}
          </InlineStatus>
        ) : (
          <InlineStatus tone="info">Loading the Rewards report…</InlineStatus>
        )}
      </div>
    );
  }

  const { members, active, pickups_this_week: pickups } = report;
  const nothingYet = members.total === 0 && report.weeks.every((w) => w.scans === 0);

  return (
    <div className="space-y-6">
      <ScreenHeader
        section="rewards_report"
        note={`Weeks run Monday to Sunday, Guam time. Updated ${guamTime(report.generated_at)}.`}
        actions={refresh}
      />
      {error && <InlineStatus tone="error">{error}</InlineStatus>}
      {nothingYet && (
        <InlineStatus tone="info" data-testid="report-empty">
          No members yet. These numbers fill in as people join Rewards and scan cards.
        </InlineStatus>
      )}

      <div
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
        data-testid="report-stats"
      >
        <Stat
          label="Members"
          value={count(members.total)}
          note={
            members.paused > 0
              ? `${plural(members.paused, "account", "accounts")} paused`
              : "None paused"
          }
        />
        <Stat
          label="Active in the last 30 days"
          value={count(active.last_30_days)}
          note={`${count(active.last_90_days)} in the last 90 days. Active means they scanned a card or used points.`}
        />
        <Stat label="New members this week" value={count(members.new_this_week)} />
        <Stat
          label="Points members hold"
          value={formatPoints(report.points_outstanding)}
          note="Points members can still spend."
        />
      </div>

      <Section
        id="report-scans"
        title="Card scans"
        description="Cards scanned and the points they gave, this week and the 4 weeks before."
      >
        <ul className="divide-y divide-hairline">
          {report.weeks.map((week) => (
            <Row
              key={week.week_starts_on}
              title={week.this_week ? "This week" : `Week of ${guamDay(week.week_starts_on)}`}
              detail={week.this_week ? `Since ${guamDay(week.week_starts_on)}` : undefined}
              numbers={`${plural(week.scans, "scan", "scans")} · ${formatPoints(week.points_issued)} points`}
            />
          ))}
        </ul>
      </Section>

      <Section
        id="report-pickups"
        title="Pickups this week"
        description="Pickups booked, picked up and missed since Monday, shop prizes and drawing prizes together."
      >
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            ["Booked", pickups.booked],
            ["Picked up", pickups.collected],
            ["No-show", pickups.no_show],
            ["Waiting now", pickups.waiting_now],
          ].map(([label, value]) => (
            <div key={label as string} className="space-y-1">
              <dt className="text-sm font-semibold text-neutral-700">{label}</dt>
              <dd className="text-2xl font-bold tabular-nums text-neutral-950">
                {count(value as number)}
              </dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section
        id="report-promotions"
        title="Claims by promotion"
        description="Cards scanned for a promotion's brands while it ran, from the last 90 days. A scan counts for both promotions when two share a brand and dates."
      >
        {report.promotions.length === 0 ? (
          <EmptyState>No promotions in the last 90 days.</EmptyState>
        ) : (
          <ul className="divide-y divide-hairline">
            {report.promotions.map((p) => (
              <Row
                key={p.id}
                title={p.title}
                badge={
                  <Badge tone={PROMOTION_STATUS[p.status].tone}>
                    {PROMOTION_STATUS[p.status].label}
                  </Badge>
                }
                detail={`${guamShortDate(p.starts_at)} to ${guamShortDate(p.ends_at)}`}
                numbers={`${plural(p.claims, "scan", "scans")} · ${plural(p.members, "member", "members")}`}
              />
            ))}
          </ul>
        )}
      </Section>

      {report.batches && (
        <Section
          id="report-batches"
          title="Claims by QR batch"
          description="How many cards in each batch were scanned. The 20 newest batches."
        >
          {report.batches.length === 0 ? (
            <EmptyState>No QR batches yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-hairline">
              {report.batches.map((b) => (
                <Row
                  key={b.id}
                  title={b.label}
                  badge={
                    <Badge tone={BATCH_STATUS[b.status].tone}>{BATCH_STATUS[b.status].label}</Badge>
                  }
                  detail={[b.brand, `${formatPoints(b.points_each)} points a card`]
                    .filter(Boolean)
                    .join(" · ")}
                  numbers={`${count(b.claimed)} of ${count(b.cards)} scanned · ${count(b.claimed_this_week)} this week`}
                />
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section
        id="report-drawings"
        title="Prize drawings"
        description="Entries in each drawing: open ones, ones waiting to be drawn, and those from the last 90 days."
      >
        {report.drawings.length === 0 ? (
          <EmptyState>No prize drawings in the last 90 days.</EmptyState>
        ) : (
          <ul className="divide-y divide-hairline">
            {report.drawings.map((d) => (
              <Row
                key={d.id}
                title={d.title}
                badge={
                  <Badge tone={DRAWING_STATUS[d.status].tone}>
                    {DRAWING_STATUS[d.status].label}
                  </Badge>
                }
                detail={d.draw_at ? `Draw ${guamShortDate(d.draw_at)}` : "No draw date yet"}
                numbers={`${plural(d.entries, "entry", "entries")} · ${plural(d.members, "member", "members")}`}
              />
            ))}
          </ul>
        )}
      </Section>

      <p className="text-sm text-neutral-600" data-testid="report-daily-limit">
        {report.daily_points_cap
          ? `Daily limit: members can use up to ${formatPoints(report.daily_points_cap)} points a day.`
          : "Daily limit: none. Members can use any number of points in a day."}{" "}
        The limit is set in Rewards shop, on the Daily limit tab.
      </p>

      {report.can_export_members && <MemberDownload api={api} />}
      {!report.can_export_members && members.total > 0 && (
        <p className="flex items-center gap-2 text-sm text-neutral-600">
          <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
          Only an Owner can download the member list.
        </p>
      )}
    </div>
  );
}
