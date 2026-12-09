import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { AMBROS_AGE_GATE_CONFIG, clearAgeGateCookie } from "@ambros/age-gate";
import { resolveCurrentGuamTarget, type PublicSiteSettings } from "../lib/siteSettings";
import type { PublicAnnouncement } from "../lib/oceania";
import { AnnouncementBanner } from "./AnnouncementBanner";
import { AmbrosCrestMark } from "./BrandMarks";
import { armReveal } from "./Reveal";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

const PRIMARY_NAV = [
  { to: "/about", label: "Our story" },
  { to: "/brands", label: "Brands" },
  { to: "/careers", label: "Careers" },
  { to: "/contact", label: "Contact" },
] as const;

const SISTER_COMPANIES = [
  { to: "/oceania/guam-hq", name: "Ambros Inc.", place: "Tamuning, Guam · headquarters" },
  { to: "/oceania/saipan-marpac", name: "MarPac", place: "Saipan, CNMI" },
  { to: "/oceania/palau-shimbros", name: "Shimbros International", place: "Koror, Palau" },
  { to: "/oceania/american-samoa-sopac", name: "SoPac", place: "Pago Pago, American Samoa" },
] as const;

const EXPLORE_LINKS = [
  { to: "/about", label: "Our story" },
  { to: "/brands", label: "Brands" },
  { to: "/oceania", label: "Island companies" },
  { to: "/community", label: "Community" },
  { to: "/events", label: "Events" },
  { to: "/careers", label: "Careers" },
  { to: "/contact", label: "Contact" },
] as const;

interface AmbrosLayoutProps {
  siteSettings: PublicSiteSettings;
  currentGuamUrlOverride?: string | null;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialAnnouncements?: PublicAnnouncement[];
  children: ReactNode;
}

export function AmbrosLayout({
  siteSettings,
  currentGuamUrlOverride,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialAnnouncements,
  children,
}: AmbrosLayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [resetFeedback, setResetFeedback] = useState(false);
  const location = useLocation();
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const firstMenuLinkRef = useRef<HTMLAnchorElement | null>(null);
  const brandLinkRef = useRef<HTMLAnchorElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const noticeSlotRef = useRef<HTMLDivElement | null>(null);
  // The drawer opens at the header's real bottom edge. While the island notice shows above
  // the sticky header that edge sits lower than --hdr, and a fixed `top: var(--hdr)` put the
  // first menu item under the header where it could not be tapped.
  const [menuTop, setMenuTop] = useState<number | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const currentGuam = resolveCurrentGuamTarget(currentGuamUrlOverride);
  const oceaniaSlugMatch = location.pathname.match(/^\/oceania\/([^/]+)\/?$/i);
  const activeBranchSlug = oceaniaSlugMatch?.[1] ?? null;

  // Close mobile drawer on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const measure = () => {
      const bottom = headerRef.current?.getBoundingClientRect().bottom;
      setMenuTop(typeof bottom === "number" && bottom > 0 ? Math.round(bottom) : null);
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    // The island notice is fetched after mount and can be dismissed while the menu is open;
    // either one moves the header, so watch the notice slot and the header themselves.
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(() => measure()) : null;
    if (noticeSlotRef.current) observer?.observe(noticeSlotRef.current);
    if (headerRef.current) observer?.observe(headerRef.current);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [menuOpen]);

  // Escape closes mobile drawer + lock body scroll while open
  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    firstMenuLinkRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // Crossing into the desktop layout (>= 900px) hides the menu, so close it there too; that
  // also releases the scroll lock above.
  useEffect(() => {
    if (!menuOpen || typeof window.matchMedia !== "function") return;
    const desktop = window.matchMedia("(min-width: 900px)");
    const onChange = () => {
      if (desktop.matches) setMenuOpen(false);
    };
    onChange();
    desktop.addEventListener?.("change", onChange);
    return () => desktop.removeEventListener?.("change", onChange);
  }, [menuOpen]);

  // Hairline under the sticky header once the page scrolls.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    armReveal();
  }, []);

  const handlePreviewAgeGateReset = () => {
    if (!IS_PREVIEW) return;
    clearAgeGateCookie({ cookieName: AMBROS_AGE_GATE_CONFIG.cookieName });
    if (typeof document !== "undefined") {
      delete document.documentElement.dataset.age;
    }
    setResetFeedback(true);
  };

  return (
    <div className="app-frame flex flex-col text-ink">
      <a className="skip" href="#main-content">
        Skip to content
      </a>

      {/* Live auto-expiring top announcement banner (zero layout shift when empty/error) */}
      <div ref={noticeSlotRef} data-notice-slot>
        <AnnouncementBanner
          apiBaseUrl={apiBaseUrl}
          branchSlug={activeBranchSlug}
          skipRemoteFetch={skipRemoteFetch}
          initialAnnouncements={initialAnnouncements}
          onDismissed={() => {
            // The close button disappears with the notice. Keep focus inside the open menu
            // (a modal dialog); otherwise move it to the next thing on the page, the home link.
            const target = menuOpen ? firstMenuLinkRef.current : brandLinkRef.current;
            target?.focus({ preventScroll: true });
          }}
        />
      </div>

      <header
        ref={headerRef}
        className={`hdr${scrolled || menuOpen ? " is-scrolled" : ""}`}
        data-header
      >
        <div className="wrap hdr-in">
          <Link ref={brandLinkRef} to="/" className="brand" aria-label="Ambros Inc. home">
            <AmbrosCrestMark className="h-[34px] w-[37px] shrink-0" />
            <span className="brand-name">
              Ambros Inc.
              <small>Est. 1949</small>
            </span>
          </Link>

          <nav className="nav" aria-label="Primary">
            {PRIMARY_NAV.map((item) => (
              <NavLink key={item.to} to={item.to}>
                {item.label}
              </NavLink>
            ))}
            <a
              href={currentGuam.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Current Guam, 21+ events and rewards (opens in a new tab)"
              data-testid="desktop-header-current-guam"
              className="c21"
            >
              Current Guam <span className="tag21">21+</span> <span aria-hidden="true">↗</span>
            </a>
          </nav>

          <button
            ref={menuButtonRef}
            type="button"
            className="menu-btn"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={menuOpen}
            aria-controls="ambros-mobile-menu"
          >
            <span className="bars" aria-hidden="true" />
            {menuOpen ? "Close" : "Menu"}
          </button>
        </div>
      </header>

      {menuOpen && (
        <div
          id="ambros-mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="menu"
          data-testid="mobile-menu"
          style={
            menuTop === null
              ? undefined
              : { top: `${menuTop}px`, maxHeight: `calc(100dvh - ${menuTop}px)` }
          }
        >
          <nav aria-label="Mobile navigation links">
            {PRIMARY_NAV.map((item, idx) => (
              <Link
                key={item.to}
                ref={idx === 0 ? firstMenuLinkRef : undefined}
                to={item.to}
                className="menu-link"
                onClick={() => setMenuOpen(false)}
              >
                {item.label} <span aria-hidden="true">→</span>
              </Link>
            ))}
          </nav>
          <a
            href={currentGuam.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Current Guam, 21+ events and rewards (opens in a new tab)"
            data-testid="mobile-drawer-current-guam"
            onClick={() => setMenuOpen(false)}
            className="c21"
          >
            Current Guam <span className="tag21">21+</span> <span aria-hidden="true">↗</span>
          </a>
        </div>
      )}

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="foot">
        <div className="wrap">
          <p className="foot-greet">{siteSettings.footer_greeting}</p>
          <div className="foot-top">
            <div className="foot-brand">
              <AmbrosCrestMark className="h-[48px] w-[52px] shrink-0" tone="onDark" />
              <div>
                <p className="serif">Ambros Inc.</p>
                <p>
                  Family-owned since 1949.
                  <br />
                  Proud veteran-owned company.
                </p>
              </div>
            </div>
            <div>
              <h2>Headquarters</h2>
              <p>
                Harmon Industrial Park
                <br />
                124 Chalan Achote Drive
                <br />
                Tamuning, Guam 96913
              </p>
              <p className="mt-2.5">
                <a href="tel:+16714771826" className="foot-tel">
                  (671) 477-1826
                </a>
              </p>
            </div>
            <div>
              <h2>Island companies</h2>
              <ul>
                {SISTER_COMPANIES.map((co) => (
                  <li key={co.to}>
                    <Link to={co.to}>{co.name}</Link>
                    <span>{co.place}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2>Explore</h2>
              <ul>
                {EXPLORE_LINKS.map((item) => (
                  <li key={item.to}>
                    <Link to={item.to}>{item.label}</Link>
                  </li>
                ))}
              </ul>
              <p className="mt-3.5">
                <a
                  href={currentGuam.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Current Guam, 21+ events and rewards (opens in a new tab)"
                  data-testid="footer-current-guam-link"
                  className="c21"
                >
                  Current Guam <span className="tag21">21+</span> <span aria-hidden="true">↗</span>
                </a>
              </p>
            </div>
          </div>
          <div
            className="foot-base"
            style={{ paddingBottom: "max(0px, env(safe-area-inset-bottom))" }}
          >
            <span>© {new Date().getFullYear()} Ambros Inc. · Generations serving Micronesia.</span>
            {/* Notice on its own line, then the legal links on one line (never a ragged wrap). */}
            <span className="foot-legal">
              <span>{siteSettings.responsible_drinking_notice}</span>
              <span className="foot-links" data-testid="footer-legal-links">
                <Link to="/privacy">Privacy</Link>
                <Link to="/terms">Terms</Link>
                {IS_PREVIEW && (
                  <button type="button" data-ag-reset onClick={handlePreviewAgeGateReset}>
                    {resetFeedback ? "Age gate cleared" : "Reset age gate"}
                  </button>
                )}
              </span>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
