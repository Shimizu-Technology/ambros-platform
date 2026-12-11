import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import type { AdminMeResponse, PermissionKey } from "../types/admin";
import { ConfirmDialog, InlineStatus, TabRow } from "../ui";
import { UnsavedRegistryContext, type UnsavedRegistry } from "../ui/unsavedRegistry";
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
  const lastReset = useRef(resetNonce);

  useEffect(() => {
    const allowed = permittedKey ? (permittedKey.split(",") as CareersTabId[]) : [];
    const next = permittedTab(tab, allowed);
    if (next !== tab) setTab(next);
  }, [permittedKey, tab]);

  // Picking Careers in the sidebar again starts over on its first tab.
  useEffect(() => {
    if (resetNonce === lastReset.current) return;
    lastReset.current = resetNonce;
    const allowed = permittedKey ? (permittedKey.split(",") as CareersTabId[]) : [];
    setTab(permittedTab(initialTab, allowed));
    setJobFilter((prev) => ({ jobId: null, nonce: prev.nonce + 1 }));
  }, [resetNonce, initialTab, permittedKey]);

  // Editors inside the tabs report unsaved changes here (useUnsavedChangesWarning), and on to the
  // shell. Switching tabs while something is unsaved asks first instead of dropping it.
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
  const [pending, setPending] = useState<{ tab: CareersTabId; jobId: number | null } | null>(null);

  function go(next: CareersTabId, jobId: number | null) {
    if (next === "applications") setJobFilter((prev) => ({ jobId, nonce: prev.nonce + 1 }));
    setTab(next);
    tabToUrl(next);
  }

  function request(next: CareersTabId, jobId: number | null = null) {
    if (!permitted.includes(next) || (next === tab && next !== "applications")) return;
    if (dirtyKeys.current.size > 0) setPending({ tab: next, jobId });
    else go(next, jobId);
  }

  const panel =
    tab === "postings" && permitted.includes("postings") ? (
      <CareersJobs
        key={`jobs-${resetNonce}`}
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
      <CareersFormTemplates key={`templates-${resetNonce}`} api={api} me={me} />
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
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const next = pending;
          setPending(null);
          if (next) go(next.tab, next.jobId);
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
