import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ClerkProvider, SignIn, useAuth, useClerk, useUser } from "@clerk/react";
import { ClerkOfflineError } from "@clerk/react/errors";
import { AdminLayout } from "./components/AdminLayout";
import { AuditLogsView } from "./components/AuditLogsView";
import { AuthStateScreen } from "./components/AuthStateScreen";
import { BranchesAnnouncementsView } from "./components/BranchesAnnouncementsView";
import { BrandsView } from "./components/BrandsView";
import { CareersView } from "./components/CareersView";
import { CommunityEventsView } from "./components/CommunityEventsView";
import { ContactDesksView } from "./components/ContactDesksView";
import { HistoryMilestonesView } from "./components/HistoryMilestonesView";
import { InquiriesView } from "./components/InquiriesView";
import { LeadershipView } from "./components/LeadershipView";
import { MediaLibraryView } from "./components/MediaLibraryView";
import { PromotionsView } from "./components/PromotionsView";
import { RewardQrBatchesView } from "./components/RewardQrBatchesView";
import { RewardsPickupView } from "./components/RewardsPickupView";
import { RewardsShopView } from "./components/RewardsShopView";
import { RolesView } from "./components/RolesView";
import { SectionOverviewView } from "./components/SectionOverviewView";
import { LegalPagesView } from "./components/LegalPagesView";
import { SiteSettingsView } from "./components/SiteSettingsView";
import { StaffManagementView } from "./components/StaffManagementView";
import { ThisWeekView } from "./components/ThisWeekView";
import { AdminApiError, createAdminApiClient, type AdminApiClient } from "./lib/api";
import { ACTIVITY_URL_KEYS } from "./lib/activityLog";
import { ensureShellIndex, pushShellEntry, shellIndex } from "./lib/shellHistory";
import { STAFF_SIGN_IN_APPEARANCE } from "./lib/clerkAppearance";
import { canAny } from "./lib/permissions";
import { canOpen } from "./lib/sections";
import { ConfirmDialog, forgetScrollPosition } from "./ui";
import { UnsavedRegistryContext, type UnsavedRegistry } from "./ui/unsavedRegistry";
import type { AdminMeResponse, AdminSectionId } from "./types/admin";

export interface AdminShellSessionProps {
  isLoaded: boolean;
  isSignedIn: boolean;
  userEmail?: string | null;
  api: AdminApiClient;
  onOpenMfaSetup?: () => void;
  onSignOut: () => void;
  signInSlot?: ReactNode;
}

type BackendGateState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "authorized"; me: AdminMeResponse }
  | { status: "access_denied"; code: string; message: string }
  | { status: "mfa_required"; code: string; message: string }
  | { status: "invalid_session"; code: string; message: string }
  | { status: "unavailable"; code: string; message: string };

const VALID_ADMIN_SECTIONS: ReadonlySet<AdminSectionId> = new Set<AdminSectionId>([
  "dashboard",
  "staff",
  "roles",
  "homepage",
  "site_settings",
  "audit_logs",
  "branches",
  "announcements",
  "inquiries",
  "brands",
  "history",
  "leadership",
  "contact_desks",
  "events",
  "this_week",
  "careers",
  "applications",
  "promotions",
  "rewards_qr",
  "rewards_shop",
  "rewards_pickup",
  "media",
]);

function parseSectionFromUrl(): AdminSectionId {
  if (typeof window === "undefined") return "dashboard";
  const raw = new URLSearchParams(window.location.search).get("section");
  if (raw && VALID_ADMIN_SECTIONS.has(raw as AdminSectionId)) {
    return raw as AdminSectionId;
  }
  return "dashboard";
}

function syncSectionToUrl(section: AdminSectionId, clearSectionParams: boolean) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    const hadSectionParam = url.searchParams.has("section");
    url.searchParams.set("section", section);
    if (
      clearSectionParams &&
      (hadSectionParam || section === "careers" || section === "applications")
    ) {
      url.searchParams.delete("tab");
      url.searchParams.delete("ref");
    }
    // The Activity log keeps its filters in the URL; they don't follow you to another section.
    if (clearSectionParams && section !== "audit_logs") {
      ACTIVITY_URL_KEYS.forEach((key) => url.searchParams.delete(key));
    }
    // A section the person picks is a new history entry, so Back returns to the screen (and the
    // filters) they left. Re-picking the screen they're on adds nothing.
    const next = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== current) pushShellEntry(next);
  } catch {
    // Ignore history errors in restricted test environments
  }
}

export function AdminShell({
  isLoaded,
  isSignedIn,
  userEmail,
  api,
  onOpenMfaSetup,
  onSignOut,
  signInSlot,
}: AdminShellSessionProps) {
  const [gate, setGate] = useState<BackendGateState>({ status: "idle" });
  const [activeSection, setActiveSection] = useState<AdminSectionId>(() => parseSectionFromUrl());
  const [sectionSelectTick, setSectionSelectTick] = useState(0);

  // Screens with unsaved changes (useUnsavedChangesWarning). A section switch or Back/Forward
  // asks first instead of dropping what was typed.
  const dirtyKeys = useRef(new Set<string>());
  const registry = useMemo<UnsavedRegistry>(
    () => ({
      setDirty: (key, dirty) => {
        if (dirty) dirtyKeys.current.add(key);
        else dirtyKeys.current.delete(key);
      },
    }),
    [],
  );
  const [pendingLeave, setPendingLeave] = useState<
    { kind: "select"; section: AdminSectionId } | { kind: "pop"; steps: number } | null
  >(null);
  // The history position of the screen on view (lib/shellHistory), so a Back/Forward the person
  // cancels can be undone, and one they confirm done again, by moving with history.go.
  const shownIdx = useRef<number | null>(null);
  // The section on view, for the popstate listener (registered once).
  const activeRef = useRef(activeSection);
  activeRef.current = activeSection;
  // The next popstate is one the shell caused itself (history.go): run this instead of asking.
  const ownPop = useRef<(() => void) | null>(null);
  useEffect(() => {
    try {
      shownIdx.current = ensureShellIndex();
    } catch {
      // Ignore history errors in restricted test environments
    }
  }, []);

  const showSection = useCallback((nextSection: AdminSectionId) => {
    setActiveSection(nextSection);
    setSectionSelectTick((tick) => tick + 1);
    syncSectionToUrl(nextSection, true);
    if (typeof window !== "undefined") shownIdx.current = shellIndex();
    // A new screen starts at its top, with keyboard and screen-reader focus on its content.
    if (typeof window !== "undefined") {
      window.requestAnimationFrame?.(() => {
        document.getElementById("admin-main")?.focus({ preventScroll: true });
        if (window.scrollY !== 0) window.scrollTo(0, 0);
      });
    }
  }, []);

  const handleSelectSection = useCallback(
    (nextSection: AdminSectionId) => {
      // Picking the screen already on view replaces nothing, so it never asks.
      if (dirtyKeys.current.size > 0 && nextSection !== activeRef.current)
        setPendingLeave({ kind: "select", section: nextSection });
      else showSection(nextSection);
    },
    [showSection],
  );

  const leave = () => {
    const next = pendingLeave;
    setPendingLeave(null);
    if (!next) return;
    // The screen unmounts, and its own cleanup (useShellUnsaved) takes it off the dirty list.
    if (next.kind === "select") {
      showSection(next.section);
      return;
    }
    // Do the Back/Forward again, then show where it lands.
    ownPop.current = () => {
      forgetScrollPosition();
      shownIdx.current = shellIndex();
      setActiveSection(parseSectionFromUrl());
    };
    window.history.go(next.steps);
  };

  const loadAuthorization = useCallback(async () => {
    setGate({ status: "loading" });
    try {
      const me = await api.getMe();
      setGate({ status: "authorized", me });
      // A screen this person can't open (or one that isn't built yet) shows the Overview.
      setActiveSection((prev) => (canOpen(me, prev) ? prev : "dashboard"));
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (
          err.code === "staff_not_invited" ||
          err.code === "staff_deactivated" ||
          err.error === "access_denied"
        ) {
          setGate({ status: "access_denied", code: err.code, message: err.message });
          return;
        }
        if (err.code === "staff_mfa_required" || err.error === "mfa_required") {
          setGate({ status: "mfa_required", code: err.code, message: err.message });
          return;
        }
        if (
          err.status === 401 ||
          err.code === "invalid_staff_token" ||
          err.code === "missing_staff_token" ||
          err.error === "unauthorized"
        ) {
          setGate({ status: "invalid_session", code: err.code, message: err.message });
          return;
        }
        setGate({ status: "unavailable", code: err.code, message: err.message });
        return;
      }

      setGate({
        status: "unavailable",
        code: "unexpected_error",
        message: "Unable to verify your staff session right now.",
      });
    }
  }, [api]);

  // Two-step sign-in applies to the whole session (spec §3a): any admin request can answer
  // staff_mfa_required (for example after an Owner adds a sensitive permission mid-session),
  // and the shell then goes straight to the two-step prompt.
  useEffect(() => {
    if (!api.subscribeMfaRequired) return undefined;
    return api.subscribeMfaRequired((error) => {
      setGate({ status: "mfa_required", code: error.code, message: error.message });
    });
  }, [api]);

  // Screens that keep filters in the URL push history entries (the Activity log); Back to one of
  // those entries shows that screen again.
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const own = ownPop.current;
      if (own) {
        ownPop.current = null;
        own();
        return;
      }
      const popped = shellIndex(event.state);
      const from = shownIdx.current;
      const section = parseSectionFromUrl();
      // Unsaved changes, and the Back/Forward would replace the screen: go back to where it was
      // (history.go by the difference, so the list stays as it was), then ask.
      if (
        dirtyKeys.current.size > 0 &&
        section !== activeRef.current &&
        popped !== null &&
        from !== null &&
        popped !== from
      ) {
        ownPop.current = () => {};
        window.history.go(from - popped);
        setPendingLeave({ kind: "pop", steps: popped - from });
        return;
      }
      // A dialog or the phone menu may still be open: the new screen keeps its own scroll.
      forgetScrollPosition();
      shownIdx.current = popped;
      setActiveSection(section);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setGate({ status: "idle" });
      return;
    }
    void loadAuthorization();
  }, [isLoaded, isSignedIn, loadAuthorization]);

  if (!isLoaded) {
    return <AuthStateScreen kind="loading" />;
  }

  if (!isSignedIn) {
    return <AuthStateScreen kind="signed_out" signInSlot={signInSlot} />;
  }

  if (gate.status === "idle" || gate.status === "loading") {
    return <AuthStateScreen kind="loading" />;
  }

  if (gate.status === "access_denied") {
    return (
      <AuthStateScreen
        kind="access_denied"
        code={gate.code}
        message={gate.message}
        userEmail={userEmail}
        onSignOut={onSignOut}
      />
    );
  }

  if (gate.status === "mfa_required") {
    return (
      <AuthStateScreen
        kind="mfa_required"
        code={gate.code}
        message={gate.message}
        userEmail={userEmail}
        onOpenMfaSetup={onOpenMfaSetup}
        onRetry={() => void loadAuthorization()}
        onSignOut={onSignOut}
      />
    );
  }

  if (gate.status === "invalid_session") {
    return (
      <AuthStateScreen
        kind="invalid_session"
        code={gate.code}
        message={gate.message}
        userEmail={userEmail}
        onRetry={() => void loadAuthorization()}
        onSignOut={onSignOut}
      />
    );
  }

  if (gate.status === "unavailable") {
    return (
      <AuthStateScreen
        kind="unavailable"
        code={gate.code}
        message={gate.message}
        userEmail={userEmail}
        onRetry={() => void loadAuthorization()}
        onSignOut={onSignOut}
      />
    );
  }

  const { me } = gate;
  // A Back or Forward to a screen this person can't open (or one that isn't built) shows the
  // Overview, and the sidebar marks Overview as the current row.
  const shownSection: AdminSectionId = canOpen(me, activeSection) ? activeSection : "dashboard";

  return (
    <UnsavedRegistryContext.Provider value={registry}>
      <AdminLayout
        me={me}
        activeSection={shownSection}
        onSelectSection={handleSelectSection}
        onSignOut={onSignOut}
      >
        {shownSection === "dashboard" ? (
          <SectionOverviewView me={me} api={api} onNavigate={handleSelectSection} />
        ) : activeSection === "staff" ? (
          <StaffManagementView api={api} currentStaffUserId={me.staff_user.id} />
        ) : activeSection === "roles" && me.permitted_sections.includes("roles") ? (
          <RolesView api={api} activeOwnerCount={me.active_owner_count} />
        ) : activeSection === "homepage" && me.permitted_sections.includes("homepage") ? (
          <SiteSettingsView api={api} canEdit={canAny(me, "ambros.homepage", "manage")} />
        ) : activeSection === "site_settings" && me.permitted_sections.includes("site_settings") ? (
          <LegalPagesView api={api} canEdit={canAny(me, "admin.site_settings", "manage")} />
        ) : activeSection === "branches" && me.permitted_sections.includes("branches") ? (
          <BranchesAnnouncementsView api={api} me={me} mode="branches_and_announcements" />
        ) : activeSection === "announcements" && me.permitted_sections.includes("announcements") ? (
          <BranchesAnnouncementsView api={api} me={me} mode="announcements_only" />
        ) : activeSection === "brands" && me.permitted_sections.includes("brands") ? (
          <BrandsView api={api} />
        ) : activeSection === "inquiries" && me.permitted_sections.includes("inquiries") ? (
          <InquiriesView api={api} me={me} />
        ) : activeSection === "history" && me.permitted_sections.includes("history") ? (
          <HistoryMilestonesView api={api} me={me} />
        ) : activeSection === "leadership" && me.permitted_sections.includes("leadership") ? (
          <LeadershipView api={api} me={me} />
        ) : activeSection === "contact_desks" && me.permitted_sections.includes("contact_desks") ? (
          <ContactDesksView api={api} me={me} />
        ) : activeSection === "audit_logs" && me.permitted_sections.includes("audit_logs") ? (
          <AuditLogsView api={api} />
        ) : activeSection === "events" && me.permitted_sections.includes("events") ? (
          <CommunityEventsView api={api} me={me} />
        ) : activeSection === "this_week" && me.permitted_sections.includes("this_week") ? (
          <ThisWeekView api={api} canManage={canAny(me, "current.events", "manage")} />
        ) : activeSection === "promotions" && me.permitted_sections.includes("promotions") ? (
          <PromotionsView api={api} canManage={canAny(me, "current.promotions", "manage")} />
        ) : activeSection === "rewards_qr" && me.permitted_sections.includes("rewards_qr") ? (
          <RewardQrBatchesView api={api} />
        ) : activeSection === "rewards_shop" && me.permitted_sections.includes("rewards_shop") ? (
          <RewardsShopView
            api={api}
            canViewCatalog={canAny(me, "current.rewards_catalog", "view")}
            canManageCatalog={canAny(me, "current.rewards_catalog", "manage")}
            canViewRedemptions={canAny(me, "current.redemptions", "view")}
            canManageRedemptions={canAny(me, "current.redemptions", "manage")}
          />
        ) : activeSection === "rewards_pickup" &&
          me.permitted_sections.includes("rewards_pickup") ? (
          <RewardsPickupView api={api} />
        ) : activeSection === "media" && me.permitted_sections.includes("media") ? (
          <MediaLibraryView api={api} me={me} onNavigate={handleSelectSection} />
        ) : activeSection === "careers" && me.permitted_sections.includes("careers") ? (
          <CareersView api={api} me={me} initialTab="postings" resetNonce={sectionSelectTick} />
        ) : activeSection === "applications" && me.permitted_sections.includes("applications") ? (
          <CareersView api={api} me={me} initialTab="applications" resetNonce={sectionSelectTick} />
        ) : (
          <SectionOverviewView me={me} api={api} onNavigate={handleSelectSection} />
        )}
      </AdminLayout>
      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave without saving?"
        message="Your changes on this screen haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingLeave(null)}
        onConfirm={leave}
      />
    </UnsavedRegistryContext.Provider>
  );
}

function ClerkAuthenticatedAdmin() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const { signOut, openUserProfile } = useClerk();

  // Clerk Core 3's getToken() throws when the browser is offline (it used to return null); report
  // that as an unreachable API rather than a missing session, so the person isn't signed out.
  const api = useMemo(
    () =>
      createAdminApiClient(async () => {
        try {
          return await getToken();
        } catch (error) {
          if (ClerkOfflineError.is(error)) {
            throw new AdminApiError({
              status: 0,
              error: "unavailable",
              code: "api_unreachable",
              message: "You appear to be offline. Check your connection and try again.",
            });
          }
          throw error;
        }
      }),
    [getToken],
  );

  return (
    <AdminShell
      isLoaded={isLoaded}
      isSignedIn={Boolean(isSignedIn)}
      userEmail={user?.primaryEmailAddress?.emailAddress ?? null}
      api={api}
      onOpenMfaSetup={() => openUserProfile()}
      onSignOut={() => void signOut()}
      signInSlot={<SignIn routing="hash" appearance={STAFF_SIGN_IN_APPEARANCE} />}
    />
  );
}

export function App() {
  const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

  if (!publishableKey || publishableKey.trim().length === 0) {
    return <AuthStateScreen kind="unconfigured" />;
  }

  return (
    // Every Clerk redirect stays on the admin. Without these, Clerk falls back to the instance's
    // hosted Account Portal (accounts.dev on the development instance), so finishing a Google
    // sign-in landed staff on a second, unfamiliar sign-in page.
    <ClerkProvider
      publishableKey={publishableKey.trim()}
      signInUrl="/"
      signUpUrl="/"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      afterSignOutUrl="/"
    >
      <ClerkAuthenticatedAdmin />
    </ClerkProvider>
  );
}
