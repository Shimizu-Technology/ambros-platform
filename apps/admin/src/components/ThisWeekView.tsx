import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, ExternalLink, RefreshCw } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminEventCandidate,
  AdminEventCandidatesResponse,
  AdminOutboundClickRow,
  EventCandidateStatus,
} from "../types/admin";

/**
 * Current Guam "This Week on Guam" (p2.02): the HåfaPass curation queue and partner link clicks.
 * Polled HåfaPass events wait here and never publish on their own. Promoting one creates a Current
 * Guam event that links to HåfaPass; ignoring one hides it for good. Screen visibility follows
 * `current.events` view; the promote and ignore controls only render for `current.events` manage
 * (the API checks every request anyway).
 */
interface ThisWeekViewProps {
  api: AdminApiClient;
  canManage: boolean;
}

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base sm:text-sm text-neutral-950";

const FILTERS: { id: EventCandidateStatus; label: string }[] = [
  { id: "candidate", label: "Waiting" },
  { id: "promoted", label: "Promoted" },
  { id: "ignored", label: "Ignored" },
];

const GUAM_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Pacific/Guam",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function guamWhen(iso: string | null): string {
  if (!iso) return "Date to be announced";
  const at = Date.parse(iso);
  return Number.isNaN(at) ? "Date to be announced" : `${GUAM_FORMAT.format(at)} (Guam)`;
}

function price(cents: number | null): string | null {
  if (cents === null || cents === undefined) return null;
  return cents === 0 ? "Free" : `From $${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

interface Draft {
  link: string;
  adultOnly: boolean;
  giveaway: boolean;
}

function readFilterFromUrl(): EventCandidateStatus {
  if (typeof window === "undefined") return "candidate";
  const value = new URLSearchParams(window.location.search).get("queue");
  return value === "promoted" || value === "ignored" ? value : "candidate";
}

function writeFilterToUrl(filter: EventCandidateStatus) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (filter === "candidate") url.searchParams.delete("queue");
    else url.searchParams.set("queue", filter);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore history errors in restricted test environments
  }
}

export function ThisWeekView({ api, canManage }: ThisWeekViewProps) {
  const [filter, setFilter] = useState<EventCandidateStatus>(() => readFilterFromUrl());
  const [data, setData] = useState<AdminEventCandidatesResponse | null>(null);
  const [clicks, setClicks] = useState<AdminOutboundClickRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const [clicksError, setClicksError] = useState<string | null>(null);

  // The queue and the click counts load separately, so a failed count never hides the queue.
  // Each has its own request-ID guard: only the newest request of each kind may update the view.
  const latestLoad = useRef(0);
  const latestClicks = useRef(0);
  const loadQueue = useCallback(async () => {
    const requestId = ++latestLoad.current;
    setLoading(true);
    setLoadError(null);
    try {
      const queue = await api.listEventCandidates(filter);
      if (requestId === latestLoad.current) setData(queue);
    } catch (err) {
      if (requestId === latestLoad.current) {
        setLoadError(
          err instanceof AdminApiError ? err.message : "Unable to load the HåfaPass queue.",
        );
      }
    } finally {
      if (requestId === latestLoad.current) setLoading(false);
    }
  }, [api, filter]);

  const loadClicks = useCallback(async () => {
    const requestId = ++latestClicks.current;
    setClicksError(null);
    try {
      const counts = await api.listOutboundClicks();
      if (requestId === latestClicks.current) setClicks(counts.outbound_clicks);
    } catch (err) {
      if (requestId === latestClicks.current) {
        setClicksError(err instanceof AdminApiError ? err.message : "Unable to load link taps.");
      }
    }
  }, [api]);

  const load = useCallback(async () => {
    await Promise.all([loadQueue(), loadClicks()]);
  }, [loadQueue, loadClicks]);

  // A decision that settles after the filter changed reloads the filter showing now, not the one
  // it started under.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    void loadClicks();
  }, [loadClicks]);

  function selectFilter(next: EventCandidateStatus) {
    setFilter(next);
    writeFilterToUrl(next);
    setNotice(null);
  }

  // Manage controls need both the screen-level permission and the API's own answer.
  const manage = canManage && data?.can_manage !== false;

  function draftFor(candidate: AdminEventCandidate): Draft {
    return drafts[candidate.id] ?? { link: "", adultOnly: candidate.adults_only, giveaway: false };
  }

  function updateDraft(candidate: AdminEventCandidate, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [candidate.id]: { ...draftFor(candidate), ...patch } }));
  }

  async function decide(candidate: AdminEventCandidate, action: "promote" | "ignore") {
    if (busyId !== null) return;
    setBusyId(candidate.id);
    setRowErrors((prev) => ({ ...prev, [candidate.id]: "" }));
    setNotice(null);
    try {
      if (action === "promote") {
        const draft = draftFor(candidate);
        await api.promoteEventCandidate(candidate.id, {
          partner_link_url: draft.link.trim() || undefined,
          age_gate_21: draft.adultOnly,
          giveaway: draft.giveaway,
        });
        setNotice(`“${candidate.title ?? "Event"}” is now live on Current Guam’s This Week tab.`);
      } else {
        await api.ignoreEventCandidate(candidate.id);
        setNotice(`“${candidate.title ?? "Event"}” won’t show in the queue again.`);
      }
      await loadRef.current();
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [candidate.id]: err instanceof AdminApiError ? err.message : "That didn’t save. Try again.",
      }));
    } finally {
      setBusyId(null);
    }
  }

  const feed = data?.feed;
  const candidates = data?.event_candidates ?? [];

  return (
    <section className="space-y-6" data-testid="this-week-view">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-neutral-950">This Week on Guam</h2>
          <p className="max-w-2xl text-sm text-neutral-600">
            HåfaPass events wait here until someone on the Current Guam team promotes them. Nothing
            from HåfaPass shows on Current Guam on its own. If HåfaPass is down, the events you
            already promoted stay live.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
      </header>

      {feed ? (
        <p className="text-sm text-neutral-700" data-testid="feed-status">
          {feed.configured
            ? feed.last_synced_at
              ? `Last HåfaPass check: ${guamWhen(feed.last_synced_at)}.`
              : "Waiting for the first HåfaPass check."
            : "The HåfaPass feed isn’t connected on this server yet (HAFAPASS_API_BASE_URL), so the queue won’t fill."}
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {notice}
        </p>
      ) : null}

      {loadError ? (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {loadError}
        </p>
      ) : null}

      <div
        role="tablist"
        aria-label="HåfaPass queue"
        className="flex flex-nowrap gap-2 overflow-x-auto pb-1"
      >
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={filter === option.id}
            onClick={() => selectFilter(option.id)}
            className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ${
              filter === option.id
                ? "border-neutral-900 bg-neutral-900 text-white"
                : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50"
            }`}
          >
            {option.label}
            {data?.counts?.[option.id] ? ` (${data.counts[option.id]})` : ""}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <p className="text-sm text-neutral-600">Loading the queue…</p>
      ) : candidates.length === 0 ? (
        <p
          className="rounded-xl border px-5 py-6 text-sm text-neutral-600"
          style={{ backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" }}
          data-testid="queue-empty"
        >
          {filter === "candidate"
            ? "Nothing waiting. New HåfaPass events show up here after the next check."
            : filter === "promoted"
              ? "No HåfaPass events promoted yet."
              : "No ignored events."}
        </p>
      ) : (
        <ul className="space-y-4" aria-label="HåfaPass events">
          {candidates.map((candidate) => {
            const draft = draftFor(candidate);
            const busy = busyId === candidate.id;
            const meta = [
              candidate.venue,
              candidate.category_label,
              candidate.organizer_name,
              price(candidate.price_from_cents),
            ].filter(Boolean);
            return (
              <li
                key={candidate.id}
                className="space-y-3 rounded-xl border p-5"
                style={{
                  backgroundColor: "var(--ambros-white)",
                  borderColor: "var(--ambros-hairline)",
                }}
                data-testid={`candidate-${candidate.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="break-words text-lg font-bold text-neutral-950">
                      {candidate.title ?? "Untitled HåfaPass event"}
                    </h3>
                    <p className="text-sm text-neutral-700">{guamWhen(candidate.starts_at)}</p>
                    {meta.length ? (
                      <p className="break-words text-sm text-neutral-600">{meta.join(" · ")}</p>
                    ) : null}
                  </div>
                  {candidate.adults_only ? (
                    <span className="rounded bg-neutral-900 px-2 py-0.5 text-xs font-bold text-white">
                      21+
                    </span>
                  ) : null}
                </div>
                {candidate.summary ? (
                  <p className="text-sm text-neutral-700">{candidate.summary}</p>
                ) : null}
                {candidate.hafapass_url ? (
                  <a
                    href={candidate.hafapass_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-sm font-semibold text-neutral-900 underline"
                  >
                    See it on HåfaPass <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : null}

                {candidate.status === "promoted" && candidate.curated_event ? (
                  <p className="text-sm text-neutral-700">
                    Live as <code className="break-all">{candidate.curated_event.slug}</code>,
                    linking to{" "}
                    <span className="break-all">{candidate.curated_event.partner_link_url}</span>
                  </p>
                ) : null}

                {candidate.status === "candidate" && manage ? (
                  <div
                    className="space-y-3 border-t pt-3"
                    style={{ borderColor: "var(--ambros-hairline)" }}
                  >
                    <label className="block space-y-1.5 text-sm">
                      <span className="font-semibold text-neutral-800">
                        HåfaPass /go/ link (optional)
                      </span>
                      <input
                        type="url"
                        inputMode="url"
                        placeholder={`${feed?.web_base_url ?? "https://hafapass…"}/go/CODE`}
                        value={draft.link}
                        onChange={(e) => updateDraft(candidate, { link: e.target.value })}
                        className={INPUT}
                        aria-describedby={`link-help-${candidate.id}`}
                      />
                      <span
                        id={`link-help-${candidate.id}`}
                        className="block text-xs text-neutral-600"
                      >
                        Paste the link a HåfaPass admin made for Ambros. Leave it blank to link to
                        the event page with Current Guam tracking tags.
                      </span>
                    </label>
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-neutral-800">
                      <label className="inline-flex min-h-11 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={draft.adultOnly}
                          disabled={candidate.adults_only}
                          onChange={(e) => updateDraft(candidate, { adultOnly: e.target.checked })}
                        />
                        21+ event{candidate.adults_only ? " (set by HåfaPass)" : ""}
                      </label>
                      <label className="inline-flex min-h-11 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={draft.giveaway}
                          onChange={(e) => updateDraft(candidate, { giveaway: e.target.checked })}
                        />
                        Has a giveaway
                      </label>
                    </div>
                    {rowErrors[candidate.id] ? (
                      <p role="alert" className="text-sm text-red-700">
                        {rowErrors[candidate.id]}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void decide(candidate, "promote")}
                        className="min-h-11 rounded-lg bg-neutral-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {busy ? "Saving…" : "Promote to Current Guam"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void decide(candidate, "ignore")}
                        className="min-h-11 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 disabled:opacity-60"
                      >
                        Ignore
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <section className="space-y-3" aria-labelledby="clicks-heading">
        <h3 id="clicks-heading" className="text-lg font-bold text-neutral-950">
          Ticket and golf link taps
        </h3>
        <p className="text-sm text-neutral-600">
          Taps on HåfaPass and HafaGolf links from the This Week tab. Counts only: no names, phone
          numbers or IP addresses are kept.
        </p>
        {clicksError ? (
          <p
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            data-testid="clicks-error"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {clicksError}
          </p>
        ) : clicks === null ? (
          <p className="text-sm text-neutral-600">Loading link taps…</p>
        ) : clicks.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm" data-testid="click-counts">
              <thead className="text-neutral-600">
                <tr>
                  <th className="py-2 pr-4 font-semibold">Event</th>
                  <th className="py-2 pr-4 font-semibold">Links to</th>
                  <th className="py-2 pr-4 text-right font-semibold">Last 7 days</th>
                  <th className="py-2 pr-4 text-right font-semibold">All time</th>
                </tr>
              </thead>
              <tbody>
                {clicks.map((row) => (
                  <tr
                    key={row.curated_event_id}
                    className="border-t"
                    style={{ borderColor: "var(--ambros-hairline)" }}
                    data-testid={`clicks-${row.curated_event_id}`}
                  >
                    <td className="py-2 pr-4 text-neutral-900">
                      {row.title}
                      {row.is_sample ? (
                        <span className="ml-2 text-xs text-neutral-500">Sample</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 text-neutral-700">
                      {row.source_kind === "hafagolf" ? "HafaGolf" : "HåfaPass"}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.clicks_last_7_days}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.clicks_total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-neutral-600">
            No HåfaPass or HafaGolf events on Current Guam yet.
          </p>
        )}
      </section>
    </section>
  );
}
