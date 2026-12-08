import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowUpRight, Menu, Star, X } from "lucide-react";
import { AMBROS_AGE_GATE_CONFIG, clearAgeGateCookie } from "@ambros/age-gate";
import { resolveCurrentGuamTarget, type PublicSiteSettings } from "../lib/siteSettings";
import type { PublicAnnouncement } from "../lib/oceania";
import { AnnouncementBanner } from "./AnnouncementBanner";
import { AmbrosCrestMark } from "./BrandMarks";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

const PRIMARY_NAV = [
  { to: "/about", label: "Our Story" },
  { to: "/brands", label: "Brands" },
  { to: "/oceania", label: "Oceania" },
  { to: "/community", label: "Community" },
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

function renderFooterGreeting(greeting: string): ReactNode {
  if (greeting.endsWith("!")) {
    return (
      <>
        {greeting.slice(0, -1)}
        <span style={{ color: "var(--ambros-crimson)" }}>!</span>
      </>
    );
  }
  return greeting;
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
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const currentGuam = resolveCurrentGuamTarget(currentGuamUrlOverride);
  const oceaniaSlugMatch = location.pathname.match(/^\/oceania\/([^/]+)\/?$/i);
  const activeBranchSlug = oceaniaSlugMatch?.[1] ?? null;

  // Close mobile drawer on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  // Escape closes mobile drawer + lock body scroll while open
  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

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

  const handleCloseMenu = () => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  };

  const handlePreviewAgeGateReset = () => {
    if (!IS_PREVIEW) return;
    clearAgeGateCookie({ cookieName: AMBROS_AGE_GATE_CONFIG.cookieName });
    if (typeof document !== "undefined") {
      delete document.documentElement.dataset.age;
    }
    setResetFeedback(true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#121212]">
      {/* Slim desktop-only heritage ribbon (hidden <768px so mobile never clips mid-word) */}
      <div className="hidden md:block bg-[#0e0e0e] text-[#a9a59e]">
        <div className="ambros-wrap flex h-[30px] items-center justify-between gap-4">
          <p className="ambros-display m-0 text-[12px] font-semibold uppercase tracking-[0.16em]">
            Family-owned since 1949 · Proud veteran-owned company
          </p>
          <span className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.16em] text-[#8c8880]">
            Guam · Saipan · Palau · American Samoa
          </span>
        </div>
      </div>

      {/* Live auto-expiring top announcement banner (zero layout shift when empty/error) */}
      <AnnouncementBanner
        apiBaseUrl={apiBaseUrl}
        branchSlug={activeBranchSlug}
        skipRemoteFetch={skipRemoteFetch}
        initialAnnouncements={initialAnnouncements}
      />

      {/* Sticky crisp-white header (68px) */}
      <header
        className="sticky top-0 z-40 border-b bg-white"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <div className="ambros-wrap flex h-[68px] items-center gap-3 sm:gap-5">
          <Link
            to="/"
            className="flex min-w-0 shrink-0 items-center gap-2.5 sm:gap-3 text-left no-underline"
            aria-label="Ambros Inc. home"
          >
            <AmbrosCrestMark className="h-9 w-10 sm:h-11 sm:w-12 shrink-0" />
            <span className="ambros-display block whitespace-nowrap text-[15px] font-semibold uppercase leading-[1.1] tracking-[0.12em] text-[#121212]">
              Ambros Inc.
              <span className="hidden 2xl:block text-[11.5px] font-medium tracking-[0.16em] text-[#5f5c57]">
                Generations Serving Oceania
              </span>
            </span>
          </Link>

          {/* Desktop Navigation (>= 1280px) — strictly single-line nowrap, fits cleanly inside container */}
          <nav aria-label="Primary" className="ml-auto hidden xl:flex items-center gap-1">
            {PRIMARY_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `ambros-display ambros-nav-link whitespace-nowrap rounded-[2px] px-2.5 py-2 text-[14px] font-semibold uppercase tracking-[0.1em] no-underline ${
                    isActive ? "bg-[#f6f5f2] text-[#e22526]" : "text-[#121212]"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}

            <a
              href={currentGuam.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Current Guam, 21+ events and rewards (opens in a new tab)"
              data-testid="desktop-header-current-guam"
              className="ambros-display ml-2 inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 px-2 py-2 text-[13px] font-semibold uppercase tracking-[0.09em] text-[#5f5c57] no-underline hover:text-[#121212]"
            >
              <span>Current Guam</span>
              <span className="rounded-[2px] bg-[#121212] px-1 py-0.5 text-[10px] leading-none text-white">
                21+
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>

            <Link
              to="/contact?door=new_account"
              className="ambros-btn ambros-btn--line ml-2 min-h-[40px] h-[40px] px-4 text-[13.5px]"
            >
              Become a Customer
            </Link>
          </nav>

          {/* Mobile & Tablet sticky control (< 1280px): crisp single menu button (zero overflow at 1024–1279px) */}
          <div className="ml-auto flex xl:hidden shrink-0 items-center">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={menuOpen}
              aria-controls="ambros-mobile-menu"
              className="ambros-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[2px] border border-[#121212]/25 bg-white text-[#121212]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Full-height obsidian mobile drawer */}
      {menuOpen && (
        <div
          id="ambros-mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="ambros-mobile-drawer fixed inset-0 z-50 flex flex-col bg-[#121212] text-white"
        >
          <div className="ambros-wrap flex h-[68px] shrink-0 items-center justify-between border-b border-white/15">
            <span className="ambros-display text-[13.5px] font-semibold uppercase tracking-[0.18em] text-[#b9b6b0]">
              Ambros Inc. · Est. 1949
            </span>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={handleCloseMenu}
              aria-label="Close navigation menu"
              className="ambros-press inline-flex h-11 w-11 items-center justify-center rounded-[2px] border border-white/30 bg-transparent text-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="ambros-wrap flex flex-1 flex-col overflow-y-auto overscroll-contain py-6">
            <nav aria-label="Mobile navigation links" className="flex flex-col">
              {PRIMARY_NAV.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMenuOpen(false)}
                  className="ambros-display border-b border-white/15 py-3 text-[32px] font-bold uppercase leading-none tracking-[0.02em] text-white no-underline"
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="mt-6 space-y-3">
              <Link
                to="/contact?door=new_account"
                onClick={() => setMenuOpen(false)}
                className="ambros-btn ambros-btn--line-white w-full"
              >
                Become a Customer
              </Link>
              <a
                href={currentGuam.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Current Guam, 21+ events and rewards (opens in a new tab)"
                data-testid="mobile-drawer-current-guam"
                onClick={() => setMenuOpen(false)}
                className="ambros-display inline-flex h-[48px] w-full items-center justify-center gap-2 rounded-[2px] border border-white/20 bg-white/[0.06] px-4 text-[14px] font-semibold uppercase tracking-[0.12em] text-[#e8e6e1] no-underline hover:bg-white/10"
              >
                <span>Current Guam</span>
                <span className="rounded-[2px] bg-[#e22526] px-1.5 py-0.5 text-[10.5px] leading-none text-white">
                  21+
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="main-content" className="flex-1">
        {children}
      </main>

      {/* Refined Obsidian Editorial Footer with 4px Crimson Top Bar */}
      <footer className="border-t-4 border-[#e22526] bg-[#141414] text-[#e8e6e1]">
        <div className="ambros-wrap pt-12 sm:pt-[68px] pb-10">
          {/* Tasteful, unclipped Håfa Adai! greeting */}
          <div className="border-b border-white/10 pb-8 sm:pb-10">
            <p className="ambros-display m-0 pt-1 text-[clamp(2.25rem,7vw,4rem)] font-bold uppercase leading-[1.05] tracking-[-0.005em] text-white">
              {renderFooterGreeting(siteSettings.footer_greeting)}
            </p>
            <p className="m-0 mt-3 max-w-[58ch] text-[15.5px] leading-[1.55] text-[#b9b6b0]">
              Thank you for visiting the Ambros family. 124 Chalan Achote Drive, Tamuning, GU 96913
              {" · "}
              <a
                href="tel:+16714771826"
                className="whitespace-nowrap text-[#e8e6e1] underline decoration-[#e22526]/70 underline-offset-4 hover:text-white"
              >
                (671) 477-1826
              </a>
            </p>
          </div>

          {/* Compact Link Grid (2-col on mobile so footer stays concise; 4-col on desktop) */}
          <div className="mt-10 grid grid-cols-2 gap-x-6 gap-y-9 lg:grid-cols-[minmax(0,4fr)_repeat(3,minmax(0,2fr))]">
            {/* Brand identity block — crest directly on charcoal with crisp white keyline (no pasted white square) */}
            <div className="col-span-2 lg:col-span-1 flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <AmbrosCrestMark className="h-11 w-12 shrink-0" tone="onDark" />
                <div>
                  <span className="ambros-display block text-[15px] font-semibold uppercase tracking-[0.14em] text-white">
                    Ambros Inc.
                  </span>
                  <span className="block text-[13px] text-[#9b9891]">Family-owned since 1949</span>
                </div>
              </div>

              <p className="m-0 inline-flex items-center gap-2 text-[13px] font-medium text-[#d8d5cf]">
                <Star
                  className="h-3.5 w-3.5 fill-[#e22526] text-[#e22526] shrink-0"
                  aria-hidden="true"
                />
                <span>Proud Veteran Owned Company</span>
              </p>

              {/* Social links (clean URLs, 40px tap targets) */}
              <div className="flex items-center gap-2 pt-1">
                <a
                  href="https://www.facebook.com/ambros1949/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Ambros Inc. on Facebook"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-[2px] border border-white/15 bg-white/[0.03] text-[#d8d5cf] hover:border-white/35 hover:text-white"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
                    <path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H7v3h3v7h3v-7h3l1-3h-4v-2c0-.6.4-1 1-1Z" />
                  </svg>
                </a>
                <a
                  href="https://www.youtube.com/channel/UC4NQPVthAWNAigRSY2tcVXA"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Ambros Inc. on YouTube"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-[2px] border border-white/15 bg-white/[0.03] text-[#d8d5cf] hover:border-white/35 hover:text-white"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
                    <path d="M21.6 7.2a2.7 2.7 0 0 0-1.9-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.7.5a2.7 2.7 0 0 0-1.9 1.9C2 9 2 12 2 12s0 3 .4 4.8a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.7.5 7.7.5s6 0 7.7-.5a2.7 2.7 0 0 0 1.9-1.9c.4-1.8.4-4.8.4-4.8s0-3-.4-4.8ZM10 15.2V8.8l5.3 3.2-5.3 3.2Z" />
                  </svg>
                </a>
              </div>
            </div>

            <div>
              <h2 className="ambros-display m-0 mb-3.5 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#8c8880]">
                Company
              </h2>
              <ul className="m-0 grid list-none gap-2.5 p-0 text-[15px]">
                <li>
                  <Link
                    to="/about"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Our Story
                  </Link>
                </li>
                <li>
                  <Link
                    to="/brands"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Brand Portfolio
                  </Link>
                </li>
                <li>
                  <Link
                    to="/community"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Community Impact
                  </Link>
                </li>
                <li>
                  <Link
                    to="/events"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Signature Events
                  </Link>
                </li>
                <li>
                  <Link
                    to="/careers"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Careers
                  </Link>
                </li>
                <li>
                  <Link
                    to="/contact"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Contact Us
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="ambros-display m-0 mb-3.5 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#8c8880]">
                Island Companies
              </h2>
              <ul className="m-0 grid list-none gap-2.5 p-0 text-[15px]">
                <li>
                  <Link
                    to="/oceania/guam-hq"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Guam HQ · Harmon
                  </Link>
                </li>
                <li>
                  <Link
                    to="/oceania/saipan-marpac"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    MarPac · Saipan
                  </Link>
                </li>
                <li>
                  <Link
                    to="/oceania/palau-shimbros"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Shimbros · Palau
                  </Link>
                </li>
                <li>
                  <Link
                    to="/oceania/american-samoa-sopac"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    SoPac · Am. Samoa
                  </Link>
                </li>
              </ul>
            </div>

            <div className="col-span-2 lg:col-span-1">
              <h2 className="ambros-display m-0 mb-3.5 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#8c8880]">
                Visit &amp; Legal
              </h2>
              <ul className="m-0 grid list-none gap-2.5 p-0 text-[15px]">
                <li className="text-[#b9b6b0]">Harmon Industrial Park, Guam</li>
                <li>
                  <Link
                    to="/privacy"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Privacy &amp; Applicant Notice
                  </Link>
                </li>
                <li>
                  <Link
                    to="/terms"
                    className="text-[#e8e6e1] no-underline hover:text-white hover:underline decoration-[#e22526] underline-offset-4"
                  >
                    Terms of Use
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          {/* Quiet direct outbound reference to standalone Current Guam site */}
          <div className="mt-10 border-t border-white/10 pt-6 text-[14px] text-[#9b9891]">
            <span>Also from Ambros: </span>
            <a
              href={currentGuam.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Current Guam, 21+ events and rewards (opens in a new tab)"
              data-testid="footer-current-guam-link"
              className="inline-flex items-center gap-1 font-semibold text-white no-underline hover:underline decoration-[#e22526] underline-offset-4"
            >
              <span>Current Guam</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#e22526]" aria-hidden="true" />
            </a>
            <span> · 21+ events &amp; rewards</span>
          </div>
        </div>

        {/* Clean Bottom Legal Bar */}
        <div
          className="border-t border-white/10 py-5 text-[13px] text-[#8c8880]"
          style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
        >
          <div className="ambros-wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <span>© {new Date().getFullYear()} Ambros Inc.</span>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span>{siteSettings.responsible_drinking_notice}</span>
              {IS_PREVIEW && (
                <button
                  type="button"
                  data-ag-reset
                  onClick={handlePreviewAgeGateReset}
                  className="cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] font-medium text-[#d8d5cf] underline underline-offset-4 hover:text-white"
                >
                  {resetFeedback ? "Age gate cleared" : "Reset age gate"}
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
