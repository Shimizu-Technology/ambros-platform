import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  ChevronDown,
  Gift,
  History,
  Home,
  Image,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  Package,
  PhoneCall,
  QrCode,
  ScrollText,
  Settings,
  ShoppingBag,
  Ticket,
  UserRound,
  UserSearch,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import type { AdminMeResponse, AdminSectionId } from "../types/admin";
import { assignmentLabel } from "../lib/permissions";
import { SECTIONS, navItemFor, targetFor, visibleNavGroups } from "../lib/sections";
import { lockScroll, scrollLockCount, unlockScroll } from "../ui";
import { cx } from "../ui/cx";

const ICONS: Partial<Record<AdminSectionId, LucideIcon>> = {
  dashboard: LayoutDashboard,
  media: Image,
  homepage: Home,
  brands: Package,
  history: History,
  leadership: UserRound,
  events: CalendarDays,
  branches: Building2,
  announcements: Bell,
  contact_desks: PhoneCall,
  this_week: Ticket,
  promotions: Megaphone,
  messages: Mail,
  rewards_qr: QrCode,
  rewards_shop: ShoppingBag,
  rewards_pickup: Gift,
  members: UserSearch,
  inquiries: Inbox,
  careers: Briefcase,
  staff: Users,
  roles: KeyRound,
  site_settings: Settings,
  audit_logs: ScrollText,
};

const SETTINGS_OPEN_KEY = "ambros-admin.settings-open";
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Settings starts open; someone who folds it away finds it folded next time. */
function readSettingsOpen(): boolean {
  try {
    return window.localStorage.getItem(SETTINGS_OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeSettingsOpen(open: boolean) {
  try {
    window.localStorage.setItem(SETTINGS_OPEN_KEY, open ? "1" : "0");
  } catch {
    // Private windows can refuse storage; the group just starts open next time.
  }
}

/** The small amber label that says this is the test site, never the live one. */
function TestSiteLabel() {
  return (
    <span
      data-testid="test-site-label"
      className="inline-flex shrink-0 items-center rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900"
    >
      Test site
    </span>
  );
}

interface AdminLayoutProps {
  me: AdminMeResponse;
  activeSection: AdminSectionId;
  onSelectSection: (section: AdminSectionId) => void;
  onSignOut: () => void;
  children: ReactNode;
}

export function AdminLayout({
  me,
  activeSection,
  onSelectSection,
  onSignOut,
  children,
}: AdminLayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const groups = visibleNavGroups(me);
  const activeItem = navItemFor(activeSection);
  const isTestSite = me.platform_mode === "preview";

  const settingsHasActive = groups.some(
    (group) => group.collapsible && group.items.includes(activeItem),
  );
  // Opening a Settings screen (from a tile, a link or Back) unfolds Settings so its row shows.
  // After that the person's own click wins: they can fold it even while on a Settings screen.
  const [settingsOpen, setSettingsOpen] = useState(() => readSettingsOpen() || settingsHasActive);
  const [unfoldedFor, setUnfoldedFor] = useState<AdminSectionId | null>(
    settingsHasActive ? activeItem : null,
  );
  if (settingsHasActive && unfoldedFor !== activeItem) {
    setUnfoldedFor(activeItem);
    setSettingsOpen(true);
  } else if (!settingsHasActive && unfoldedFor !== null) {
    setUnfoldedFor(null);
  }
  const showSettings = settingsOpen;

  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerTitleId = useId();

  // Phone menu: the page behind can't scroll or take focus, Tab stays inside, Escape closes it,
  // and focus goes back to the Menu button.
  // Why the menu is closing: "navigate" (a screen was picked, or sign out) leaves the new screen
  // at its top and lets the screen take focus; anything else returns to the Menu button.
  const closeReasonRef = useRef<"navigate" | "dismiss">("dismiss");
  useLayoutEffect(() => {
    if (!menuOpen) return;
    closeReasonRef.current = "dismiss";
    lockScroll();
    const current = drawerRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    (current ?? closeButtonRef.current)?.focus();
    // The current row in view when the list is long.
    current?.scrollIntoView?.({ block: "nearest" });
    const opener = menuButtonRef.current;
    return () => {
      const navigating = closeReasonRef.current === "navigate";
      unlockScroll({ restoreScroll: !navigating });
      // A dialog still open above keeps focus; so does a newly picked screen.
      if (!navigating && scrollLockCount() === 0 && opener?.isConnected) opener.focus();
    };
  }, [menuOpen]);

  // A layout effect, like the focus move: the menu hears Escape and Tab the moment it shows.
  useLayoutEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      // A dialog stacked above the menu (it holds its own lock) handles its own keys.
      if (scrollLockCount() > 1) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const nodes = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !drawerRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !drawerRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  // The phone menu is only for phones: widening the window past it closes it.
  useEffect(() => {
    if (!menuOpen || typeof window.matchMedia !== "function") return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (wide.matches) setMenuOpen(false);
    };
    wide.addEventListener?.("change", onChange);
    return () => wide.removeEventListener?.("change", onChange);
  }, [menuOpen]);

  function closeForNavigation() {
    if (menuOpen) closeReasonRef.current = "navigate";
    setMenuOpen(false);
  }

  function go(item: AdminSectionId) {
    onSelectSection(targetFor(me, item));
    closeForNavigation();
  }

  function signOut() {
    closeForNavigation();
    onSignOut();
  }

  function toggleSettings() {
    const next = !showSettings;
    setSettingsOpen(next);
    writeSettingsOpen(next);
  }

  function renderRow(item: AdminSectionId) {
    const Icon = ICONS[item] ?? LayoutDashboard;
    const isActive = item === activeItem;
    return (
      <li key={item}>
        <button
          type="button"
          data-nav-item={item}
          onClick={() => go(item)}
          aria-current={isActive ? "page" : undefined}
          className={cx(
            "flex w-full min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-left text-[15px] font-medium",
            "transition-colors duration-150 motion-reduce:transition-none",
            isActive
              ? "bg-neutral-950 text-white"
              : "text-neutral-800 hover:bg-neutral-100 hover:text-neutral-950",
          )}
        >
          <Icon
            className="h-[18px] w-[18px] shrink-0"
            style={isActive ? { color: "var(--ambros-crimson)" } : undefined}
            aria-hidden="true"
          />
          <span className="min-w-0">{SECTIONS[item].label}</span>
        </button>
      </li>
    );
  }

  function renderNav(idPrefix: string) {
    return (
      <nav aria-label="Admin sections" className="space-y-5 px-3 py-4">
        {groups.map((group) => {
          if (!group.label) {
            return (
              <ul key="top" className="space-y-1">
                {group.items.map(renderRow)}
              </ul>
            );
          }
          const headingId = `${idPrefix}-${group.label.replace(/\W+/g, "-").toLowerCase()}`;
          if (group.collapsible) {
            return (
              <div key={group.label} className="border-t border-hairline pt-3">
                <button
                  type="button"
                  id={headingId}
                  data-testid="nav-group-heading"
                  aria-expanded={showSettings}
                  aria-controls={`${headingId}-list`}
                  onClick={toggleSettings}
                  className="flex w-full min-h-11 items-center justify-between rounded-lg px-3 text-left text-[13px] font-semibold uppercase tracking-wider text-neutral-600 hover:bg-neutral-100"
                >
                  {group.label}
                  <ChevronDown
                    className={cx(
                      "h-4 w-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                      showSettings && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </button>
                {showSettings && (
                  <ul
                    id={`${headingId}-list`}
                    aria-labelledby={headingId}
                    className="mt-1 space-y-1"
                  >
                    {group.items.map(renderRow)}
                  </ul>
                )}
              </div>
            );
          }
          return (
            <div key={group.label}>
              <p
                id={headingId}
                data-testid="nav-group-heading"
                className="px-3 pb-1 text-[13px] font-semibold uppercase tracking-wider text-neutral-600"
              >
                {group.label}
              </p>
              <ul aria-labelledby={headingId} className="space-y-1">
                {group.items.map(renderRow)}
              </ul>
            </div>
          );
        })}
      </nav>
    );
  }

  const account = (
    <div className="shrink-0 space-y-3 border-t border-hairline p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="min-w-0 space-y-1">
        <p className="truncate text-sm font-semibold text-neutral-950">{me.staff_user.full_name}</p>
        <p className="truncate text-xs text-neutral-600">{me.staff_user.email}</p>
        <div className="flex flex-wrap gap-1 pt-1">
          {me.staff_user.roles.map((r, idx) => (
            <span
              key={`${r.role_slug}-${r.branch_id ?? "all"}-${r.pickup_store_id ?? "all"}-${idx}`}
              className="inline-flex max-w-full items-center rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-800"
            >
              <span className="truncate">{assignmentLabel(r)}</span>
            </span>
          ))}
        </div>
      </div>
      {/* Slice SI1: older staff know who to ask (the Owner who invited them, or another Owner). */}
      {me.help_contact && (
        <p className="text-sm text-neutral-700" data-testid="help-contact">
          Need help? Ask{" "}
          <a
            href={`mailto:${me.help_contact.email}`}
            className="inline-flex min-h-11 items-center font-semibold text-neutral-950 underline underline-offset-2"
          >
            {me.help_contact.name}
          </a>
        </p>
      )}
      <button
        type="button"
        onClick={signOut}
        className="flex w-full min-h-11 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Sign out
      </button>
    </div>
  );

  const brand = (
    <div className="min-w-0">
      <p
        className="text-[11px] font-bold uppercase tracking-[0.2em]"
        style={{ color: "var(--ambros-crimson)" }}
      >
        Ambros
      </p>
      <p className="text-base font-bold tracking-tight text-neutral-950">Staff admin</p>
    </div>
  );

  return (
    <div
      className="min-h-svh min-w-0 lg:flex"
      style={{ backgroundColor: "var(--ambros-stone)", color: "var(--ambros-black)" }}
    >
      {/* Hidden while the phone menu is open: everything outside the menu is out of reach then. */}
      {!menuOpen && (
        <a
          href="#admin-main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:bg-white focus:px-4 focus:text-sm focus:font-semibold focus:text-neutral-950 focus:shadow-lg"
        >
          Skip to main content
        </a>
      )}

      {/* Desktop sidebar: the list scrolls on its own, the account stays at the bottom. */}
      <aside
        className="hidden border-r border-hairline lg:sticky lg:top-0 lg:flex lg:h-svh lg:w-64 lg:shrink-0 lg:flex-col"
        style={{ backgroundColor: "var(--ambros-white)" }}
        data-testid="desktop-sidebar"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline px-4 py-4">
          {brand}
          {isTestSite && <TestSiteLabel />}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{renderNav("side")}</div>
        {account}
      </aside>

      {/* Phone menu */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 touch-none bg-black/40"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={drawerTitleId}
            data-testid="nav-drawer"
            className="absolute inset-y-0 left-0 flex h-full w-80 max-w-[85vw] flex-col shadow-xl transition-transform duration-200 ease-out starting:-translate-x-4 motion-reduce:transition-none"
            style={{ backgroundColor: "var(--ambros-white)" }}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline py-3 pl-4 pr-2">
              <div className="flex min-w-0 items-center gap-2">
                <h2 id={drawerTitleId} className="sr-only">
                  Menu
                </h2>
                {brand}
                {isTestSite && <TestSiteLabel />}
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-neutral-700 hover:bg-neutral-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div
              data-testid="nav-drawer-scroll"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            >
              {renderNav("drawer")}
            </div>
            {account}
          </div>
        </div>
      )}

      {/* Main column: never wider than the screen (min-w-0), so a phone never zooms out. */}
      <div className="flex min-w-0 flex-1 flex-col" inert={menuOpen || undefined}>
        <header
          className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-hairline px-4 sm:px-6 lg:hidden"
          style={{ backgroundColor: "var(--ambros-white)" }}
        >
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-neutral-300 px-3 text-sm font-semibold text-neutral-900 hover:bg-neutral-100"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            Menu
          </button>
          <p className="min-w-0 truncate text-base font-bold tracking-tight text-neutral-950">
            Ambros staff admin
          </p>
          {isTestSite && (
            <span className="ml-auto">
              <TestSiteLabel />
            </span>
          )}
        </header>

        <main
          id="admin-main"
          tabIndex={-1}
          className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
