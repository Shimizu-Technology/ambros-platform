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
import { MembersView } from "./components/MembersView";
import { RewardsReportView } from "./components/RewardsReportView";
import { MessagesView } from "./components/MessagesView";
import { NotificationRecipientsView } from "./components/NotificationRecipientsView";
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
import { UploadQueueProvider } from "./components/UploadQueueProvider";
import { AdminApiError, createAdminApiClient, type AdminApiClient } from "./lib/api";
import { ACTIVITY_URL_KEYS } from "./lib/activityLog";
import { URL_REPLACED_EVENT } from "./lib/inquiryWords";
import { STAFF_SIGN_IN_APPEARANCE } from "./lib/clerkAppearance";
import { canAny } from "./lib/permissions";
import { canOpen, SECTIONS } from "./lib/sections";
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
  | { status: "access_denied"; code: string }
  | { status: "mfa_required"; code: string }
  | { status: "invalid_session"; code: string }
  | { status: "unavailable"; code: string };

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
  "rewards_report",
  "rewards_qr",
  "rewards_shop",
  "rewards_pickup",
  "members",
  "messages",
  "media",
  "notifications",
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
    // So do the Inquiries filters and search (inq_*), which can hold a customer's name.
    if (clearSectionParams && section !== "inquiries") {
      [...url.searchParams.keys()]
        .filter((key) => key.startsWith("inq_"))
        .forEach((key) => url.searchParams.delete(key));
    }
    // A section the person picks is a new history entry, so Back returns to the screen (and the
    // filters) they left. Re-picking the screen they're on adds nothing.
    const next = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== current) window.history.pushState(null, "", next);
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
  // "Open in Photos" from the upload tray: the photo the Photos screen opens (slice M-Q1).
  const [photoRequest, setPhotoRequest] = useState<{ id: number | null; nonce: number } | null>(
    null,
  );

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
  // Where staff were going when the shell asked: a section they picked, or the section a
  // Back/Forward already moved the address to (the screen with the changes stays on view).
  const [pendingLeave, setPendingLeave] = useState<{
    kind: "select" | "pop";
    section: AdminSectionId;
  } | null>(null);
  // The address of the screen on view, put back if staff stay after a Back/Forward.
  const shownUrl = useRef(typeof window === "undefined" ? "" : window.location.href);
  // The section on view, for the popstate listener (registered once).
  const activeRef = useRef(activeSection);
  activeRef.current = activeSection;
  // Whether the shell is asking right now, for handlers that must not replace the question.
  const askingRef = useRef(false);
  askingRef.current = pendingLeave !== null;

  // "Open in Photos" waiting on the move to Photos (which may ask about unsaved changes first):
  // the request and what the tray does on success happen only once the move goes ahead.
  const pendingPhoto = useRef<{ id: number | null; then?: () => void } | null>(null);
  // "Open in Pickups" from a member's page (slice M1): the pickup code the Rewards shop opens on.
  const pendingPickup = useRef<string | null>(null);
  const [pickupRequest, setPickupRequest] = useState<{ code: string } | null>(null);
  // Counts requests, so two in the same millisecond are still two.
  const photoNonce = useRef(0);

  const showSection = useCallback((nextSection: AdminSectionId) => {
    const photo = pendingPhoto.current;
    pendingPhoto.current = null;
    // A pickup opened from a member's page: the Rewards shop opens on Pickups, filtered to it.
    // Any other move clears it, so the sidebar's Rewards shop opens as usual.
    const pickupCode = pendingPickup.current;
    pendingPickup.current = null;
    setPickupRequest(pickupCode && nextSection === "rewards_shop" ? { code: pickupCode } : null);
    setActiveSection(nextSection);
    setSectionSelectTick((tick) => tick + 1);
    syncSectionToUrl(nextSection, true);
    if (typeof window !== "undefined") shownUrl.current = window.location.href;
    if (photo) {
      photoNonce.current += 1;
      setPhotoRequest({ id: photo.id, nonce: photoNonce.current });
      photo.then?.();
      // The photo's own panel opens and takes focus: the screen doesn't pull it away.
      if (photo.id !== null) return;
    }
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
      // While the shell asks, the answer decides; a sidebar pick (a screen reader can still reach
      // one behind the dialog) would replace the question.
      if (askingRef.current) return;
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
    pendingPhoto.current = null;
    pendingPickup.current = null;
    setPickupRequest(null);
    // A Back/Forward: the address is already where it went; only the screen follows.
    forgetScrollPosition();
    shownUrl.current = window.location.href;
    setActiveSection(next.section);
  };

  const stay = () => {
    const next = pendingLeave;
    setPendingLeave(null);
    // Staying: an "Open in Photos" that was waiting on the move is dropped.
    pendingPhoto.current = null;
    pendingPickup.current = null;
    // After a Back/Forward, the address returns to this screen as a new entry (the entries
    // forward of it are dropped, as after any new navigation).
    if (next?.kind === "pop") {
      try {
        window.history.pushState(null, "", shownUrl.current);
      } catch {
        // Ignore history errors in restricted test environments
      }
    }
  };

  const openPhoto = useCallback(
    (id: number | null, then?: () => void) => {
      if (askingRef.current) return;
      pendingPhoto.current = { id, then };
      handleSelectSection("media");
    },
    [handleSelectSection],
  );

  const openPickup = useCallback(
    (code: string) => {
      if (askingRef.current) return;
      pendingPickup.current = code;
      handleSelectSection("rewards_shop");
    },
    [handleSelectSection],
  );

  const loadAuthorization = useCallback(async () => {
    setGate({ status: "loading" });
    try {
      const me = await api.getMe();
      setGate({ status: "authorized", me });
      // A screen this person can't open (or one that isn't built yet) shows the Overview, and the
      // address drops what that screen would have read (an application reference, a filter).
      if (typeof window !== "undefined" && !canOpen(me, activeRef.current)) {
        try {
          const url = new URL(window.location.href);
          ["ref", "status", "tab"].forEach((key) => url.searchParams.delete(key));
          window.history.replaceState(window.history.state, "", url);
          shownUrl.current = window.location.href;
        } catch {
          // Ignore history errors in restricted test environments
        }
      }
      setActiveSection((prev) => (canOpen(me, prev) ? prev : "dashboard"));
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (
          err.code === "staff_not_invited" ||
          err.code === "staff_deactivated" ||
          err.error === "access_denied"
        ) {
          setGate({ status: "access_denied", code: err.code });
          return;
        }
        if (err.code === "staff_mfa_required" || err.error === "mfa_required") {
          setGate({ status: "mfa_required", code: err.code });
          return;
        }
        if (
          err.status === 401 ||
          err.code === "invalid_staff_token" ||
          err.code === "missing_staff_token" ||
          err.error === "unauthorized"
        ) {
          setGate({ status: "invalid_session", code: err.code });
          return;
        }
        setGate({ status: "unavailable", code: err.code });
        return;
      }

      setGate({ status: "unavailable", code: "unexpected_error" });
    }
  }, [api]);

  // Two-step sign-in applies to the whole session (spec §3a): any admin request can answer
  // staff_mfa_required (for example after an Owner adds a sensitive permission mid-session),
  // and the shell then goes straight to the two-step prompt.
  useEffect(() => {
    if (!api.subscribeMfaRequired) return undefined;
    return api.subscribeMfaRequired((error) => {
      setGate({ status: "mfa_required", code: error.code });
    });
  }, [api]);

  // Screens that keep filters in the URL push history entries (the Activity log); Back to one of
  // those entries shows that screen again.
  useEffect(() => {
    const onPop = () => {
      // A Back or Forward replaces any move to Photos still waiting on a question.
      pendingPhoto.current = null;
      const section = parseSectionFromUrl();
      // The same screen (an Activity log filter, the skip link's #admin-main): nothing to ask.
      if (section === activeRef.current) {
        shownUrl.current = window.location.href;
        // Back then Forward (or two Backs to a revisit) while the shell asks: the address is on
        // this screen again, so the question about leaving it is moot.
        setPendingLeave((cur) => (cur?.kind === "pop" ? null : cur));
        return;
      }
      // Unsaved changes: history stays where the browser put it, the screen stays, and the shell
      // asks. Another Back/Forward while it asks only updates where Leave goes.
      if (dirtyKeys.current.size > 0) {
        setPendingLeave({ kind: "pop", section });
        return;
      }
      // A dialog or the phone menu may still be open: the new screen keeps its own scroll.
      forgetScrollPosition();
      shownUrl.current = window.location.href;
      pendingPickup.current = null;
      setPickupRequest(null);
      setActiveSection(section);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // A screen that rewrites its own address in place (the Inquiries filters and search) tells the
  // shell, so "Keep editing" after a Back puts back that address, not the one first shown. Only
  // while the shell isn't asking: then the address is the Back target, not the screen's.
  useEffect(() => {
    const onReplaced = () => {
      if (!askingRef.current && parseSectionFromUrl() === activeRef.current) {
        shownUrl.current = window.location.href;
      }
    };
    window.addEventListener(URL_REPLACED_EVENT, onReplaced);
    return () => window.removeEventListener(URL_REPLACED_EVENT, onReplaced);
  }, []);

  // Signed out, or the session needs attention: there's no screen to stay on or leave.
  useEffect(() => {
    if (gate.status !== "authorized") setPendingLeave(null);
  }, [gate.status]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setGate({ status: "idle" });
      return;
    }
    void loadAuthorization();
  }, [isLoaded, isSignedIn, loadAuthorization]);

  // A Back or Forward to a screen this person can't open (or one that isn't built) shows the
  // Overview, and the sidebar marks Overview as the current row.
  const shownSection: AdminSectionId =
    gate.status === "authorized" && canOpen(gate.me, activeSection) ? activeSection : "dashboard";

  useEffect(() => {
    const previous = document.title;
    document.title =
      gate.status === "authorized" && isSignedIn
        ? `${SECTIONS[shownSection].label} · Ambros Admin`
        : "Ambros Admin";
    return () => {
      document.title = previous;
    };
  }, [gate.status, isSignedIn, shownSection]);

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
        userEmail={userEmail}
        onRetry={() => void loadAuthorization()}
        onSignOut={onSignOut}
      />
    );
  }

  const { me } = gate;
  return (
    <UnsavedRegistryContext.Provider value={registry}>
      {/* Above the screens, so photos keep uploading while staff move between sections. */}
      <UploadQueueProvider key={me.staff_user.id} api={api} onOpenPhoto={openPhoto}>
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
          ) : activeSection === "notifications" &&
            me.permitted_sections.includes("notifications") ? (
            <NotificationRecipientsView api={api} onNavigate={handleSelectSection} />
          ) : activeSection === "homepage" && me.permitted_sections.includes("homepage") ? (
            <SiteSettingsView api={api} canEdit={canAny(me, "ambros.homepage", "manage")} />
          ) : activeSection === "site_settings" &&
            me.permitted_sections.includes("site_settings") ? (
            <LegalPagesView api={api} canEdit={canAny(me, "admin.site_settings", "manage")} />
          ) : activeSection === "branches" && me.permitted_sections.includes("branches") ? (
            <BranchesAnnouncementsView api={api} me={me} mode="branches_and_announcements" />
          ) : activeSection === "announcements" &&
            me.permitted_sections.includes("announcements") ? (
            <BranchesAnnouncementsView api={api} me={me} mode="announcements_only" />
          ) : activeSection === "brands" && me.permitted_sections.includes("brands") ? (
            <BrandsView api={api} />
          ) : activeSection === "inquiries" && me.permitted_sections.includes("inquiries") ? (
            <InquiriesView api={api} me={me} />
          ) : activeSection === "history" && me.permitted_sections.includes("history") ? (
            <HistoryMilestonesView api={api} me={me} />
          ) : activeSection === "leadership" && me.permitted_sections.includes("leadership") ? (
            <LeadershipView api={api} me={me} />
          ) : activeSection === "contact_desks" &&
            me.permitted_sections.includes("contact_desks") ? (
            <ContactDesksView api={api} me={me} />
          ) : activeSection === "audit_logs" && me.permitted_sections.includes("audit_logs") ? (
            <AuditLogsView api={api} />
          ) : activeSection === "events" && me.permitted_sections.includes("events") ? (
            <CommunityEventsView api={api} me={me} />
          ) : activeSection === "this_week" && me.permitted_sections.includes("this_week") ? (
            <ThisWeekView api={api} canManage={canAny(me, "current.events", "manage")} />
          ) : activeSection === "promotions" && me.permitted_sections.includes("promotions") ? (
            <PromotionsView api={api} canManage={canAny(me, "current.promotions", "manage")} />
          ) : activeSection === "rewards_report" &&
            me.permitted_sections.includes("rewards_report") ? (
            <RewardsReportView api={api} />
          ) : activeSection === "rewards_qr" && me.permitted_sections.includes("rewards_qr") ? (
            <RewardQrBatchesView api={api} />
          ) : activeSection === "rewards_shop" && me.permitted_sections.includes("rewards_shop") ? (
            <RewardsShopView
              api={api}
              canViewCatalog={canAny(me, "current.rewards_catalog", "view")}
              canManageCatalog={canAny(me, "current.rewards_catalog", "manage")}
              canViewRedemptions={canAny(me, "current.redemptions", "view")}
              canManageRedemptions={canAny(me, "current.redemptions", "manage")}
              openPickupCode={pickupRequest?.code ?? null}
            />
          ) : activeSection === "rewards_pickup" &&
            me.permitted_sections.includes("rewards_pickup") ? (
            <RewardsPickupView api={api} />
          ) : activeSection === "members" && me.permitted_sections.includes("members") ? (
            <MembersView
              api={api}
              onOpenPickup={
                me.permitted_sections.includes("rewards_shop") &&
                canAny(me, "current.redemptions", "view")
                  ? openPickup
                  : undefined
              }
              canAdjust={canAny(me, "current.member_points", "manage")}
              canManageAccount={canAny(me, "current.member_accounts", "manage")}
              isOwner={me.is_owner}
            />
          ) : activeSection === "messages" && me.permitted_sections.includes("messages") ? (
            <MessagesView api={api} />
          ) : activeSection === "media" && me.permitted_sections.includes("media") ? (
            <MediaLibraryView
              api={api}
              me={me}
              onNavigate={handleSelectSection}
              openPhotoRequest={photoRequest}
              onPhotoRequestHandled={() => setPhotoRequest(null)}
            />
          ) : activeSection === "careers" && me.permitted_sections.includes("careers") ? (
            <CareersView api={api} me={me} initialTab="postings" resetNonce={sectionSelectTick} />
          ) : activeSection === "applications" && me.permitted_sections.includes("applications") ? (
            <CareersView
              api={api}
              me={me}
              initialTab="applications"
              resetNonce={sectionSelectTick}
            />
          ) : (
            <SectionOverviewView me={me} api={api} onNavigate={handleSelectSection} />
          )}
        </AdminLayout>
      </UploadQueueProvider>
      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave without saving?"
        message="Your changes on this screen haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={stay}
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
