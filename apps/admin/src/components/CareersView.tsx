import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import type { AdminMeResponse, PermissionKey } from "../types/admin";
import { ConfirmDialog, InlineStatus, TabRow } from "../ui";
import { UnsavedRegistryContext, type UnsavedRegistry } from "../ui/unsavedRegistry";
import { URL_REPLACED_EVENT } from "../lib/inquiryWords";
import { ScreenHeader } from "./ScreenHeader";
import { CareersApplications } from "./CareersApplications";
import { CareersFormTemplates } from "./CareersFormTemplates";
import { CareersJobs } from "./CareersJobs";

// Careers (slice C1-HR): Jobs, Applications and Application forms, each shown only to staff who
// can see it (spec §3a). The tabs live in CareersJobs, CareersApplications and
// CareersFormTemplates.

type CareersTabId = "postings" | "applications" | "templates";

const TAB_PERMISSIONS: Record<CareersTabId, PermissionKey> = {
  postings: "careers.jobs",
  applications: "careers.applications",
  templates: "careers.templates",
};

const TAB_WORDS: Record<CareersTabId, string> = {
  postings: "Jobs",
  applications: "Applications",
  templates: "Application forms",
};

const TABS: CareersTabId[] = ["postings", "applications", "templates"];

/** The requested tab when it's permitted, otherwise the first permitted tab. */
function permittedTab(requested: CareersTabId, permitted: CareersTabId[]): CareersTabId {
  return permitted.includes(requested) ? requested : (permitted[0] ?? "postings");
}

function tabFromUrl(fallback: CareersTabId, permitted: CareersTabId[]): CareersTabId {
  if (typeof window === "undefined") return permittedTab(fallback, permitted);
  const raw = new URLSearchParams(window.location.search).get("tab");
  return permittedTab(
    (TABS as string[]).includes(raw ?? "") ? (raw as CareersTabId) : fallback,
    permitted,
  );
}

function tabToUrl(tab: CareersTabId) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState(window.history.state, "", url);
    // The shell keeps the address on view for "Keep editing" after a Back.
    window.dispatchEvent(new Event(URL_REPLACED_EVENT));
  } catch {
    // Ignore history errors in restricted test environments
  }
}

export interface CareersViewProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  initialTab?: CareersTabId;
  resetNonce?: number;
}

export function CareersView({
  api,
  me,
  initialTab = "postings",
  resetNonce = 0,
}: CareersViewProps) {
  const permitted = TABS.filter((tab) => canAny(me, TAB_PERMISSIONS[tab], "view"));
  const permittedKey = permitted.join(",");
  const [tab, setTab] = useState<CareersTabId>(() => tabFromUrl(initialTab, permitted));
  // A job's "3 applied" opens Applications on that job; each opening starts fresh.
  const [jobFilter, setJobFilter] = useState<{ jobId: number | null; nonce: number }>({
    jobId: null,
    nonce: 0,
  });
  // The sidebar pick the tabs last started over for (their keys); a pick that would drop unsaved
  // changes waits for an answer first.
  const [applied, setApplied] = useState(resetNonce);
  const lastReset = useRef(resetNonce);

  useEffect(() => {
    const allowed = permittedKey ? (permittedKey.split(",") as CareersTabId[]) : [];
    const next = permittedTab(tab, allowed);
    if (next !== tab) setTab(next);
  }, [permittedKey, tab]);

  // Editors inside the tabs report unsaved changes here (useUnsavedChangesWarning), and on to the
  // shell. Switching tabs, or picking Careers again in the sidebar, while something is unsaved
  // asks first instead of dropping it.
  const shellRegistry = useContext(UnsavedRegistryContext);
  const dirtyKeys = useRef(new Set<string>());
  const registry = useMemo<UnsavedRegistry>(
    () => ({
      setDirty: (key, dirty) => {
        if (dirty) dirtyKeys.current.add(key);
        else dirtyKeys.current.delete(key);
        shellRegistry?.setDirty(key, dirty);
      },
    }),
    [shellRegistry],
  );
  type Pending = { tab: CareersTabId; jobId: number | null; reset?: number };
  const [pending, setPending] = useState<Pending | null>(null);

  function go(next: Pending) {
    if (next.reset !== undefined) {
      // Picking Careers in the sidebar again starts over on its first tab.
      setApplied(next.reset);
      setJobFilter((prev) => ({ jobId: null, nonce: prev.nonce + 1 }));
      setTab(next.tab);
      return;
    }
    if (next.tab === "applications") {
      setJobFilter((prev) => ({ jobId: next.jobId, nonce: prev.nonce + 1 }));
    }
    setTab(next.tab);
    tabToUrl(next.tab);
  }

  function request(next: CareersTabId, jobId: number | null = null) {
    if (!permitted.includes(next) || (next === tab && next !== "applications")) return;
    if (dirtyKeys.current.size > 0) setPending({ tab: next, jobId });
    else go({ tab: next, jobId });
  }

  useEffect(() => {
    if (resetNonce === lastReset.current) return;
    lastReset.current = resetNonce;
    const allowed = permittedKey ? (permittedKey.split(",") as CareersTabId[]) : [];
    const next: Pending = {
      tab: permittedTab(initialTab, allowed),
      jobId: null,
      reset: resetNonce,
    };
    if (dirtyKeys.current.size > 0) setPending(next);
    else go(next);
    // go only sets state; it is the same on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetNonce, initialTab, permittedKey]);

  const panel =
    tab === "postings" && permitted.includes("postings") ? (
      <CareersJobs
        key={`jobs-${applied}`}
        api={api}
        me={me}
        onShowApplications={
          permitted.includes("applications") ? (jobId) => request("applications", jobId) : undefined
        }
      />
    ) : tab === "applications" && permitted.includes("applications") ? (
      <CareersApplications
        key={`applications-${jobFilter.nonce}`}
        api={api}
        me={me}
        initialJobId={jobFilter.jobId}
      />
    ) : tab === "templates" && permitted.includes("templates") ? (
      <CareersFormTemplates key={`templates-${applied}`} api={api} me={me} />
    ) : null;

  const tracked = (
    <UnsavedRegistryContext.Provider value={registry}>{panel}</UnsavedRegistryContext.Provider>
  );

  return (
    <section className="space-y-6" data-testid="admin-careers-view">
      <ScreenHeader section="careers" />
      <ConfirmDialog
        open={pending !== null}
        title="Leave without saving?"
        message="You have changes here that aren't saved. They'll be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Stay here"
        onCancel={() => {
          // Staying after a sidebar pick: the shell already took the tab off the address.
          if (pending?.reset !== undefined) tabToUrl(tab);
          setPending(null);
        }}
        onConfirm={() => {
          const next = pending;
          setPending(null);
          if (next) go(next);
        }}
      />
      {permitted.length > 1 ? (
        <TabRow
          label="Careers"
          value={tab}
          onSelect={(next) => {
            if (next !== tab) request(next);
          }}
          items={permitted.map((value) => ({ value, label: TAB_WORDS[value] }))}
          panelClassName="mt-4"
        >
          {tracked}
        </TabRow>
      ) : (
        <>
          {permitted[0] === "postings" && (
            <div data-testid="branch-manager-careers-scope">
              <InlineStatus tone="info">
                You can add and change jobs for your island. Applications and application forms are
                for HR staff.
              </InlineStatus>
            </div>
          )}
          {tracked}
        </>
      )}
    </section>
  );
}
