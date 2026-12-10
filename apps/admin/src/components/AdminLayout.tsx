import { useEffect, useState, type ReactNode } from "react";
import {
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  FileText,
  Gift,
  History,
  Home,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Package,
  PhoneCall,
  QrCode,
  ShoppingBag,
  Ticket,
  ScrollText,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import type { AdminMeResponse, AdminSectionId } from "../types/admin";
import { assignmentLabel } from "../lib/permissions";

interface NavItem {
  id: AdminSectionId;
  label: string;
  icon: LucideIcon;
}

const ALL_NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Overview", icon: LayoutDashboard },
  { id: "staff", label: "Staff", icon: Users },
  { id: "roles", label: "Roles", icon: KeyRound },
  { id: "homepage", label: "Homepage", icon: Home },
  { id: "site_settings", label: "Site Settings", icon: Settings },
  { id: "audit_logs", label: "Activity log", icon: ScrollText },
  { id: "branches", label: "Branches", icon: Building2 },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "inquiries", label: "Inquiries", icon: Inbox },
  { id: "brands", label: "Brands", icon: Package },
  { id: "history", label: "History Timeline", icon: History },
  { id: "leadership", label: "Leadership", icon: UserRound },
  { id: "contact_desks", label: "Contact Desks", icon: PhoneCall },
  { id: "events", label: "Community & Events", icon: CalendarDays },
  { id: "careers", label: "Careers", icon: Briefcase },
  { id: "applications", label: "Applications", icon: FileText },
  { id: "this_week", label: "This Week on Guam", icon: Ticket },
  { id: "promotions", label: "Promotions", icon: Megaphone },
  { id: "rewards_qr", label: "QR Batches", icon: QrCode },
  { id: "rewards_shop", label: "Rewards Shop", icon: ShoppingBag },
  { id: "rewards_pickup", label: "Rewards Pickup", icon: Gift },
];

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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNav = ALL_NAV_ITEMS.filter((item) => me.permitted_sections.includes(item.id));
  const currentNav = visibleNav.find((item) => item.id === activeSection) ?? visibleNav[0];

  useEffect(() => {
    if (!mobileMenuOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  function handleNavClick(sectionId: AdminSectionId) {
    onSelectSection(sectionId);
    setMobileMenuOpen(false);
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div className="space-y-6">
        <div className="px-4 pt-5 pb-4 border-b" style={{ borderColor: "var(--ambros-hairline)" }}>
          <p
            className="text-[11px] font-bold uppercase tracking-[0.2em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            Ambros Platform
          </p>
          <p className="mt-0.5 text-base font-bold tracking-tight text-neutral-950">Staff Admin</p>
        </div>

        <nav aria-label="Admin sections" className="px-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`flex w-full min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                  isActive
                    ? "bg-neutral-950 text-white"
                    : "text-neutral-700 hover:bg-neutral-100 hover:text-neutral-950"
                }`}
              >
                <Icon
                  className="h-4 w-4 shrink-0"
                  style={isActive ? { color: "var(--ambros-crimson)" } : undefined}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t p-4 space-y-3" style={{ borderColor: "var(--ambros-hairline)" }}>
        <div className="space-y-1">
          <p className="truncate text-sm font-semibold text-neutral-950">
            {me.staff_user.full_name}
          </p>
          <p className="truncate text-xs text-neutral-600">{me.staff_user.email}</p>
          <div className="flex flex-wrap gap-1 pt-1">
            {me.staff_user.roles.map((r, idx) => (
              <span
                key={`${r.role_slug}-${r.branch_id ?? "all"}-${r.pickup_store_id ?? "all"}-${idx}`}
                className="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-800"
              >
                {assignmentLabel(r)}
              </span>
            ))}
          </div>
          {me.mfa_verified && (
            <p className="inline-flex items-center gap-1 pt-1 text-[11px] font-medium text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              MFA Verified
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50 transition-transform duration-150 active:scale-[0.97]"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="min-h-svh lg:flex"
      style={{ backgroundColor: "var(--ambros-stone)", color: "var(--ambros-black)" }}
    >
      {/* Desktop Sidebar */}
      <aside
        className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] shadow-xl motion-safe-transition"
            style={{ backgroundColor: "var(--ambros-white)" }}
          >
            <div className="absolute right-3 top-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-neutral-700 hover:bg-neutral-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b px-4 sm:px-6 lg:px-8"
          style={{
            backgroundColor: "var(--ambros-white)",
            borderColor: "var(--ambros-hairline)",
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            {/* Single nav toggle on mobile (UI-04) */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-200 text-neutral-800 hover:bg-neutral-100 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-neutral-950">
                {currentNav?.label ?? "Staff Admin"}
              </h1>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs font-medium text-neutral-600">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
              aria-hidden="true"
            />
            <span>Preview Admin</span>
          </div>
        </header>

        {/* Consistent top gap below header across all screens (UI-08) */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
