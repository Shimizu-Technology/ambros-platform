import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowUpRight, Menu, Star, X } from "lucide-react";
import { AMBROS_AGE_GATE_CONFIG, clearAgeGateCookie } from "@ambros/age-gate";
import { CURRENT_GUAM_PALETTE } from "@ambros/ui-tokens";
import { resolveCurrentGuamTarget, type PublicSiteSettings } from "../lib/siteSettings";
import type { PublicAnnouncement } from "../lib/oceania";
import { AnnouncementBanner } from "./AnnouncementBanner";
import { AmbrosCrestMark } from "./BrandMarks";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

const PRIMARY_NAV = [
  { to: "/about", label: "About" },
  { to: "/brands", label: "Brands" },
  { to: "/oceania", label: "Oceania" },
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

  const renderCurrentGuamLink = (
    className: string,
    options: { onClick?: () => void; testId?: string; compact?: boolean } = {},
  ) => {
    const { onClick, testId, compact = false } = options;
    const content = (
      <>
        <span
          className={`${compact ? "hidden min-[400px]:inline-block h-1.5 w-1.5" : "h-2 w-2"} shrink-0 rounded-full`}
          style={{ backgroundColor: CURRENT_GUAM_PALETTE.teal }}
          aria-hidden="true"
        />
        <span>Current Guam</span>
        <span
          className={`rounded-[2px] bg-[#121212] font-semibold leading-none tracking-[0.06em] text-white ${
            compact ? "px-1 py-0.5 text-[10px]" : "px-1.5 py-0.5 text-[11px]"
          }`}
        >
          21+
        </span>
        <ArrowUpRight
          className={`${compact ? "hidden min-[390px]:inline-block h-3 w-3" : "h-3.5 w-3.5"} shrink-0`}
          aria-hidden="true"
        />
      </>
    );

    if (currentGuam.isExternal) {
      return (
        <a
          href={currentGuam.href}
          target="_blank"
          rel="noopener noreferrer"
          className={className}
          onClick={onClick}
          data-testid={testId}
        >
          {content}
        </a>
      );
    }

    return (
      <Link to={currentGuam.href} className={className} onClick={onClick} data-testid={testId}>
        {content}
      </Link>
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#121212]">
      {/* Matte-black top heritage ribbon */}
      <div className="bg-black text-[#b5b1a8]">
        <div className="ambros-wrap flex h-[30px] items-center justify-between gap-4">
          <p className="ambros-display m-0 truncate text-[12px] font-semibold uppercase tracking-[0.16em]">
            Est. 1949 · Generations Serving Oceania · Proud Veteran Owned
          </p>
          <span className="hidden md:inline-flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-white ambros-display">
            {currentGuam.isExternal ? (
              <a
                href={currentGuam.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:underline"
              >
                Current Guam (21+)
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </a>
            ) : (
              <Link
                to={currentGuam.href}
                className="inline-flex items-center gap-1 hover:underline"
              >
                Current Guam (21+)
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            )}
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
        <div className="ambros-wrap flex h-[68px] items-center gap-1.5 min-[390px]:gap-2 sm:gap-5">
          <Link
            to="/"
            className="flex min-w-0 shrink-0 items-center gap-1.5 min-[390px]:gap-2 sm:gap-3 text-left no-underline"
            aria-label="Ambros Inc. home"
          >
            <AmbrosCrestMark className="h-8 w-9 min-[390px]:h-9 min-[390px]:w-10 sm:h-11 sm:w-12 shrink-0" />
            <span className="ambros-display block whitespace-nowrap text-[13px] min-[390px]:text-[14px] sm:text-[15px] font-semibold uppercase leading-[1.1] tracking-[0.06em] min-[390px]:tracking-[0.1em] sm:tracking-[0.14em] text-[#121212]">
              Ambros Inc.
              <span className="hidden sm:block text-[11.5px] font-medium tracking-[0.16em] text-[#5f5c57]">
                Generations Serving Oceania
              </span>
            </span>
          </Link>

          {/* Desktop Navigation (>= 1000px) */}
          <nav
            aria-label="Primary"
            className="ml-auto hidden min-[1000px]:flex items-center gap-1.5"
          >
            {PRIMARY_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `ambros-display ambros-nav-link rounded-[2px] px-3 py-2 text-[15px] font-semibold uppercase tracking-[0.1em] no-underline ${
                    isActive ? "bg-[#f6f5f2] text-[#e22526]" : "text-[#121212]"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}

            {renderCurrentGuamLink(
              "ambros-display ambros-pill-cg ml-2 inline-flex h-[42px] items-center gap-2 rounded-[2px] border border-[#121212]/25 bg-[#f6f5f2] px-3 text-[13.5px] font-semibold uppercase tracking-[0.1em] text-[#121212] no-underline",
            )}

            <Link
              to="/contact?door=new_account"
              className="ambros-btn ambros-btn--red ml-2 h-[42px] px-4 text-[14.5px]"
            >
              Become a Customer
            </Link>
          </nav>

          {/* Mobile sticky controls (< 1000px): visible Current Guam 21+ pill + single nav toggle (UX-01, UI-04) */}
          <div className="ml-auto flex min-[1000px]:hidden shrink-0 items-center gap-1.5 sm:gap-2">
            {renderCurrentGuamLink(
              "ambros-display ambros-pill-cg inline-flex h-10 shrink-0 items-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-[2px] border border-[#121212]/25 bg-[#f6f5f2] px-1.5 min-[390px]:px-2 sm:px-2.5 text-[11.5px] min-[390px]:text-[12px] sm:text-[13px] font-semibold uppercase tracking-[0.04em] min-[390px]:tracking-[0.06em] sm:tracking-[0.08em] text-[#121212] no-underline",
              { testId: "mobile-header-current-guam", compact: true },
            )}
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

      {/* Full-height dark mobile drawer */}
      {menuOpen && (
        <div
          id="ambros-mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="ambros-mobile-drawer fixed inset-0 z-50 flex flex-col bg-[#121212] text-white"
        >
          <div className="ambros-wrap flex h-[68px] shrink-0 items-center justify-between border-b border-white/15">
            <span className="ambros-display text-[14px] font-semibold uppercase tracking-[0.18em] text-[#b9b6b0]">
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

          <div className="ambros-wrap flex flex-1 flex-col overflow-y-auto py-6">
            <nav aria-label="Mobile navigation links" className="flex flex-col">
              {PRIMARY_NAV.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMenuOpen(false)}
                  className="ambros-display border-b border-white/15 py-3 text-[36px] font-bold uppercase leading-none tracking-[0.02em] text-white no-underline"
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="mt-6 space-y-3">
              {renderCurrentGuamLink(
                "ambros-display inline-flex h-[50px] w-full items-center justify-center gap-2 rounded-[2px] border border-white/30 bg-white/10 px-4 text-[15px] font-semibold uppercase tracking-[0.12em] text-white no-underline",
                { onClick: () => setMenuOpen(false) },
              )}
              <Link
                to="/contact?door=new_account"
                onClick={() => setMenuOpen(false)}
                className="ambros-btn ambros-btn--red w-full"
              >
                Become a Customer
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="main-content" className="flex-1">
        {children}
      </main>

      {/* Ambros Crimson #E22526 "Håfa Adai!" Footer */}
      <footer
        className="overflow-hidden text-white"
        style={{ backgroundColor: "var(--ambros-crimson)" }}
      >
        <div className="ambros-wrap pt-14 sm:pt-20">
          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,4fr)_repeat(3,minmax(0,2fr))]">
            <div className="sm:col-span-2 lg:col-span-1">
              <div className="flex h-[100px] w-[112px] items-center justify-center rounded-[2px] bg-white">
                <AmbrosCrestMark className="h-[74px] w-[82px]" />
              </div>
              <div className="ambros-display mt-5 inline-flex items-center gap-2.5 rounded-[2px] border-[1.5px] border-white px-3 py-2 text-[14px] font-semibold uppercase tracking-[0.14em] text-white">
                <Star className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Proud Veteran Owned Company</span>
              </div>
            </div>

            <div>
              <h2 className="ambros-display m-0 mb-3.5 text-[14px] font-semibold uppercase tracking-[0.16em] text-white/80">
                Company
              </h2>
              <ul className="m-0 grid list-none gap-2 p-0 text-[15.5px]">
                <li>
                  <Link
                    to="/about"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    History &amp; Heritage
                  </Link>
                </li>
                <li>
                  <Link
                    to="/brands"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Brand Portfolio
                  </Link>
                </li>
                <li>
                  <Link
                    to="/community"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Community Impact
                  </Link>
                </li>
                <li>
                  <Link
                    to="/events"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Signature Events
                  </Link>
                </li>
                <li>
                  <Link
                    to="/careers"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Careers
                  </Link>
                </li>
                <li>
                  <Link
                    to="/contact"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Contact Us
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="ambros-display m-0 mb-3.5 text-[14px] font-semibold uppercase tracking-[0.16em] text-white/80">
                Oceania
              </h2>
              <ul className="m-0 grid list-none gap-2 p-0 text-[15.5px]">
                <li>
                  <Link
                    to="/oceania/guam-hq"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Guam HQ · Harmon
                  </Link>
                </li>
                <li>
                  <Link
                    to="/oceania/saipan-marpac"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    MarPac · Saipan
                  </Link>
                </li>
                <li>
                  <Link
                    to="/oceania/palau-shimbros"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Shimbros · Palau
                  </Link>
                </li>
                <li>
                  <Link
                    to="/oceania/american-samoa-sopac"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    SoPac · Am. Samoa
                  </Link>
                </li>
                <li>
                  {currentGuam.isExternal ? (
                    <a
                      href={currentGuam.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-white no-underline hover:underline underline-offset-4"
                    >
                      Current Guam
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <Link
                      to={currentGuam.href}
                      className="inline-flex items-center gap-1 text-white no-underline hover:underline underline-offset-4"
                    >
                      Current Guam
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </li>
              </ul>
            </div>

            <div>
              <h2 className="ambros-display m-0 mb-3.5 text-[14px] font-semibold uppercase tracking-[0.16em] text-white/80">
                Legal &amp; Visit
              </h2>
              <ul className="m-0 grid list-none gap-2 p-0 text-[15.5px]">
                <li>Harmon Industrial Park, Guam</li>
                <li>
                  <Link
                    to="/privacy"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Privacy &amp; Applicant Notice
                  </Link>
                </li>
                <li>
                  <Link
                    to="/terms"
                    className="text-white no-underline hover:underline underline-offset-4"
                  >
                    Terms of Use (IARD)
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          {/* Signature full-width Håfa Adai! greeting */}
          <p
            className="ambros-display m-0 mt-10 sm:mt-14 select-none whitespace-nowrap text-[clamp(3.1rem,18vw,14rem)] font-bold uppercase leading-[0.9] tracking-[-0.015em] text-white"
            aria-label={siteSettings.footer_greeting}
          >
            {siteSettings.footer_greeting}
          </p>
        </div>

        <div className="border-t border-white/35 py-4 text-[13.5px] text-white/95">
          <div className="ambros-wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <span>© {new Date().getFullYear()} Ambros Inc. · Generations Serving Oceania</span>
            <div className="flex flex-wrap items-center gap-4">
              <span>{siteSettings.responsible_drinking_notice}</span>
              {IS_PREVIEW && (
                <button
                  type="button"
                  data-ag-reset
                  onClick={handlePreviewAgeGateReset}
                  className="inline-flex min-w-[140px] justify-center cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-white underline underline-offset-4 opacity-90 hover:opacity-100"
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
