import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, ScrollText, Settings } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import {
  AREA_OPTIONS,
  DEFAULT_FILTERS,
  groupByDay,
  guamTime,
  hasActiveFilters,
  readFilters,
  toQuery,
  writeFilters,
  type ActivityFilters,
  type ActivityRow,
  type WhenPreset,
} from "../lib/activityLog";
import type { AuditAreaKey, AuditLogEntry, AuditLogsResponse } from "../types/admin";
import {
  ApiErrorMessage,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Select,
  TextInput,
  Toggle,
} from "../ui";
import { ScreenHeader } from "./ScreenHeader";
import { cx } from "../ui/cx";
import { optionLabel } from "../ui/optionLabel";

interface AuditLogsViewProps {
  api: AdminApiClient;
}

const WHEN_OPTIONS: { value: WhenPreset; label: string }[] = [
  { value: "", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "custom", label: "Pick dates" },
];

function currentSearch() {
  return typeof window === "undefined" ? "" : window.location.search;
}

/**
 * The Activity log: who changed what, and when, in plain sentences the API writes. Filters live in
 * the address bar (reload and Back keep them); automatic entries are hidden until switched on.
 */
export function AuditLogsView({ api }: AuditLogsViewProps) {
  const [filters, setFilters] = useState<ActivityFilters>(() => readFilters(currentSearch()));
  const [data, setData] = useState<AuditLogsResponse | null>(null);
  // The Who choices outlive a failed load, so the picker keeps working while the error shows.
  const [people, setPeople] = useState<AuditLogsResponse["filters"]["people"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const autoLabelId = useId();
  const autoHelpId = useId();
  const requestSeq = useRef(0);

  const load = useCallback(
    async (next: ActivityFilters) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const response = await api.listAuditLogs(toQuery(next));
        if (seq === requestSeq.current) {
          setData(response);
          setPeople(response.filters.people);
        }
      } catch (err) {
        if (seq === requestSeq.current) {
          // Never leave the last filter's rows (and their pager) under the new filter's controls.
          setData(null);
          setError(err);
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load(filters);
  }, [filters, load]);

  // Back and Forward step through earlier filter choices.
  useEffect(() => {
    const onPop = () => setFilters(readFilters(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const change = (patch: Partial<ActivityFilters>) => {
    const next = { ...filters, page: 1, ...patch };
    const nextUrl = writeFilters(window.location.href, next);
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    // Nothing changed (the same choice picked again): no new history entry, no reload.
    if (nextUrl === currentUrl && next.from === filters.from && next.to === filters.to) return;
    try {
      window.history.pushState(null, "", nextUrl);
    } catch {
      // History can be unavailable in restricted test environments; the screen still filters.
    }
    setFilters(next);
  };

  const days = useMemo(() => groupByDay(data?.audit_logs ?? []), [data]);
  const pagination = data?.pagination;
  const automaticChosen = filters.who === "system";
  const filtered = hasActiveFilters(filters);

  const whoKnown =
    !filters.who ||
    filters.who === "system" ||
    filters.who === "member" ||
    people.some((p) => String(p.id) === filters.who);

  return (
    <section className="space-y-6">
      <ScreenHeader
        section="audit_logs"
        actions={
          <Button
            icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            onClick={() => void load(filters)}
            disabled={loading}
          >
            Refresh
          </Button>
        }
      />

      <Card className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Who">
            <Select value={filters.who} onChange={(e) => change({ who: e.target.value })}>
              <option value="">Everyone</option>
              <option value="system">Automatic</option>
              <option value="member">Rewards members</option>
              {people.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {optionLabel(p.name)}
                </option>
              ))}
              {!whoKnown && (
                <option value={filters.who}>
                  {loading ? "Loading…" : "A person no longer listed"}
                </option>
              )}
            </Select>
          </Field>
          <Field label="Area">
            <Select
              value={filters.area}
              onChange={(e) => change({ area: e.target.value as AuditAreaKey | "" })}
            >
              <option value="">All areas</option>
              {AREA_OPTIONS.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="When">
            <Select
              value={filters.when}
              onChange={(e) => change({ when: e.target.value as WhenPreset, from: "", to: "" })}
            >
              {WHEN_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {filters.when === "custom" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="From">
              <TextInput
                type="date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(e) => change({ from: e.target.value })}
              />
            </Field>
            <Field label="To">
              <TextInput
                type="date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(e) => change({ to: e.target.value })}
              />
            </Field>
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-hairline pt-4 sm:flex-row sm:items-center sm:justify-between">
          {automaticChosen ? (
            <p className="text-[15px] text-neutral-700">
              Showing only automatic entries: things the system did by itself.
            </p>
          ) : (
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <div className="min-w-0">
                <p id={autoLabelId} className="text-[15px] font-semibold text-neutral-900">
                  Show automatic entries
                </p>
                <p id={autoHelpId} className="text-sm text-neutral-600">
                  Things the system did by itself, like loading starter content.
                </p>
              </div>
              <Toggle
                checked={filters.auto}
                onChange={(next) => change({ auto: next })}
                labelledBy={autoLabelId}
                describedBy={autoHelpId}
              />
            </div>
          )}
          {filtered && (
            <Button
              variant="quiet"
              onClick={() => change({ ...DEFAULT_FILTERS, auto: filters.auto })}
            >
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      <ApiErrorMessage
        error={error}
        fallback="The activity log didn't load. Try again."
        action={
          <Button size="md" onClick={() => void load(filters)}>
            Try again
          </Button>
        }
      />

      <div aria-busy={loading} className={cx(loading && data && "opacity-60")}>
        {!data && loading ? (
          <Card>
            <p className="text-[15px] text-neutral-600" role="status">
              Loading the activity log…
            </p>
          </Card>
        ) : days.length === 0 && !error ? (
          <Card>
            <EmptyState icon={<ScrollText aria-hidden="true" />}>
              {filtered
                ? "Nothing matches these filters. Try a wider date range or another person."
                : "Nothing has been changed yet. Changes staff make will show up here."}
            </EmptyState>
          </Card>
        ) : (
          <div className="space-y-6">
            {days.map((day) => (
              <section key={day.key} aria-labelledby={`activity-day-${day.key}`}>
                <h2
                  id={`activity-day-${day.key}`}
                  className="mb-2 text-sm font-semibold text-neutral-700"
                >
                  {day.heading}
                </h2>
                <ol className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-white">
                  {day.rows.map((row) => (
                    <ActivityRowItem key={row.entry.id} row={row} />
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
      </div>

      {pagination && pagination.total_pages > 1 && (
        <nav
          aria-label="Activity log pages"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <p className="text-[15px] text-neutral-700">
            Page {pagination.page} of {pagination.total_pages}
          </p>
          <div className="flex gap-2">
            <Button
              icon={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}
              disabled={pagination.page <= 1 || loading}
              onClick={() => change({ page: pagination.page - 1 })}
            >
              Newer
            </Button>
            <Button
              disabled={pagination.page >= pagination.total_pages || loading}
              onClick={() => change({ page: pagination.page + 1 })}
            >
              Older
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </section>
  );
}

function ActivityRowItem({ row }: { row: ActivityRow }) {
  const { entry, repeats } = row;
  const all = [entry, ...repeats];
  return (
    <li
      className={cx("px-4 py-3 sm:px-5", entry.automatic && "bg-neutral-50")}
      data-testid="activity-row"
      data-automatic={entry.automatic || undefined}
    >
      <div className="flex gap-3">
        <time
          dateTime={entry.created_at}
          className="w-[4.5rem] shrink-0 pt-0.5 text-sm tabular-nums text-neutral-600"
        >
          {guamTime(entry.created_at)}
        </time>
        <div className="min-w-0 flex-1">
          <p
            className={cx(
              "break-words pt-0.5 text-[15px] leading-snug",
              entry.automatic ? "text-neutral-600" : "text-neutral-900",
            )}
          >
            {entry.automatic && (
              <Settings
                className="mr-1.5 inline-block h-4 w-4 align-[-2px] text-neutral-500"
                aria-hidden="true"
              />
            )}
            {entry.summary}
            {repeats.length > 0 && <span className="text-neutral-500"> · {all.length} times</span>}
          </p>
          <div className="flex flex-wrap items-start gap-x-3">
            <span className="inline-flex min-h-11 items-center">
              <Badge>{entry.area.label}</Badge>
            </span>
            <TechnicalDetails entries={all} />
          </div>
        </div>
      </div>
    </li>
  );
}

function targetText(entry: AuditLogEntry) {
  return `${entry.target_type} ${entry.target_id}`;
}

/** For support: the stored action, target and request id. Closed by default. */
function TechnicalDetails({ entries }: { entries: AuditLogEntry[] }) {
  return (
    <details className="group min-w-0 basis-full text-sm text-neutral-600 sm:basis-auto sm:flex-1">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-lg text-sm font-medium text-neutral-700 underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="h-4 w-4 shrink-0 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
          aria-hidden="true"
          data-testid="details-chevron"
        />
        Technical details
      </summary>
      <div className="mt-1 space-y-3 rounded-lg border border-hairline bg-white p-3">
        {entries.map((entry) => (
          <dl
            key={entry.id}
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-all font-mono text-xs"
          >
            <dt className="font-sans font-semibold text-neutral-700">Action</dt>
            <dd>{entry.action}</dd>
            <dt className="font-sans font-semibold text-neutral-700">Target</dt>
            <dd>{targetText(entry)}</dd>
            <dt className="font-sans font-semibold text-neutral-700">Request</dt>
            <dd>{entry.request_id ?? "none"}</dd>
            <dt className="font-sans font-semibold text-neutral-700">Recorded</dt>
            <dd>{entry.created_at}</dd>
            {Object.keys(entry.metadata_json).length > 0 && (
              <>
                <dt className="font-sans font-semibold text-neutral-700">Details</dt>
                <dd className="whitespace-pre-wrap">{JSON.stringify(entry.metadata_json)}</dd>
              </>
            )}
          </dl>
        ))}
      </div>
    </details>
  );
}
