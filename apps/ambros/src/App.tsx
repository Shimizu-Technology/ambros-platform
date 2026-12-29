import { Suspense, useEffect, useMemo, useState } from "react";
import { ScrollManager } from "./components/ScrollManager";
import { RouteMeta } from "./components/RouteMeta";
import { BrowserRouter, Route, Routes, useLocation, useParams } from "react-router-dom";
import { AmbrosLayout } from "./components/AmbrosLayout";
import { armReveal } from "./components/Reveal";
import {
  isBrandDivisionSlug,
  type PublicBrandCategory,
  type PublicBrandDetailResponse,
  type PublicBrandItem,
} from "./lib/brands";
import type { PublicJobDetail, PublicJobSummary } from "./lib/careers";
import type { PublicEventDetailResponse, PublicEventItem } from "./lib/communityEvents";
import type { PublicAnnouncement, PublicBranch } from "./lib/oceania";
import {
  DEFAULT_SITE_SETTINGS,
  fetchPublicSiteSettings,
  resolveCurrentGuamTarget,
  type PublicSiteSettings,
} from "./lib/siteSettings";
import {
  AboutPage,
  BranchHubPage,
  BrandDetailPage,
  BrandsDirectoryPage,
  CareersPage,
  CommunityPage,
  ContactPage,
  EventDetailPage,
  EventsPage,
  HomePage,
  JobApplyPage,
  NotFoundPage,
  OceaniaDirectoryPage,
  PrivacyPage,
  TermsPage,
  TobaccoDivisionPage,
} from "./pages";
import type { PrerenderHeroPhoto } from "./lib/heroPrerender";
import { usePageTitle } from "./lib/pageTitle";
import { normalizePath } from "./lib/routeMeta";
import { dismissRetryNotice } from "./lib/recoverLoad";
import { initialSettingsFrom, type PrerenderData } from "./lib/prerenderData";

export interface AmbrosAppRoutesProps {
  initialSettings?: PublicSiteSettings;
  /** The page `initialSettings` were baked into; without it they apply everywhere. */
  initialPath?: string;
  initialAnnouncements?: PublicAnnouncement[];
  initialBranches?: PublicBranch[];
  initialBranch?: PublicBranch | null;
  initialBrandCategories?: PublicBrandCategory[];
  initialBrands?: PublicBrandItem[];
  initialBrandDetail?: PublicBrandDetailResponse | null;
  initialJobs?: PublicJobSummary[];
  initialJob?: PublicJobDetail | null;
  initialBranchJobs?: PublicJobSummary[];
  initialEvents?: PublicEventItem[];
  initialEventDetail?: PublicEventDetailResponse | null;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  currentGuamUrlOverride?: string | null;
  reducedMotionOverride?: boolean;
  turnstileSiteKeyOverride?: string;
  /** The settled hero photo the build prerendered; used only until the API answers. */
  initialHeroPhoto?: PrerenderHeroPhoto | null;
  /** Runs once, when the whole page is live. */
  onReady?: () => void;
}

function BrandSlugOrDivisionRoute({
  apiBaseUrl,
  skipRemoteFetch,
  initialBrandCategories,
  initialBrands,
  initialBrandDetail,
}: {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBrandCategories?: PublicBrandCategory[];
  initialBrands?: PublicBrandItem[];
  initialBrandDetail?: PublicBrandDetailResponse | null;
}) {
  const { slugOrCategory = "" } = useParams<{ slugOrCategory: string }>();
  const normalized = slugOrCategory.trim().toLowerCase();

  if (normalized === "tobacco") {
    return (
      <TobaccoDivisionPage
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialManufacturers={initialBrands}
      />
    );
  }

  if (isBrandDivisionSlug(normalized)) {
    return (
      <BrandsDirectoryPage
        fixedCategory={normalized}
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialCategories={initialBrandCategories}
        initialBrands={initialBrands}
      />
    );
  }

  return (
    <BrandDetailPage
      slugOverride={normalized}
      apiBaseUrl={apiBaseUrl}
      skipRemoteFetch={skipRemoteFetch}
      initialBrandDetail={initialBrandDetail}
    />
  );
}

function CurrentGuamExternalRedirect({ overrideUrl }: { overrideUrl?: string | null }) {
  const target = resolveCurrentGuamTarget(overrideUrl);
  usePageTitle("Current Guam");

  useEffect(() => {
    if (typeof window !== "undefined" && typeof window.location?.replace === "function") {
      try {
        window.location.replace(target.href);
      } catch {
        // Ignore in jsdom
      }
    }
  }, [target.href]);

  return (
    <div className="ambros-wrap flex flex-col items-center gap-4 py-16 text-center">
      <p className="text-[16px] text-ink-2">
        Redirecting to the standalone Current Guam experience…
      </p>
      <a href={target.href} target="_blank" rel="noopener noreferrer" className="ambros-btn">
        Open Current Guam
      </a>
    </div>
  );
}

/**
 * Sits after the page inside its Suspense boundary, so these run once the page itself is live
 * (React hydrates the boundary after the layout around it). `data-app-ready` lets tests and audits
 * tell the working app from the prerendered HTML.
 */
function PageReady({ onReady }: { onReady?: () => void }) {
  const { pathname } = useLocation();
  useEffect(() => {
    armReveal();
    document.documentElement.dataset.appReady = "true";
    // After React finishes the update that follows hydration and before any newer input.
    if (onReady) queueMicrotask(onReady);
    // Once per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The address only changes here once its page could be shown.
  useEffect(dismissRetryNotice, [pathname]);
  return null;
}

export function AmbrosAppRoutes({
  initialSettings = DEFAULT_SITE_SETTINGS,
  initialPath,
  initialAnnouncements,
  initialBranches,
  initialBranch,
  initialBrandCategories,
  initialBrands,
  initialBrandDetail,
  initialJobs,
  initialJob,
  initialBranchJobs,
  initialEvents,
  initialEventDetail,
  apiBaseUrl,
  skipRemoteFetch = false,
  currentGuamUrlOverride,
  reducedMotionOverride,
  turnstileSiteKeyOverride,
  initialHeroPhoto = null,
  onReady,
}: AmbrosAppRoutesProps) {
  const { pathname } = useLocation();
  /** undefined while loading, null when the API can't be reached. */
  const [answer, setAnswer] = useState<PublicSiteSettings | null>();
  // Until the API answers, a page shows the wording baked into it and any other page the built-in
  // wording, so an old build's privacy notice never travels from Careers to the Privacy page.
  const siteSettings = useMemo(() => {
    if (answer) return answer;
    const onInitialPage = initialPath === undefined || normalizePath(pathname) === initialPath;
    const shown = onInitialPage ? initialSettings : DEFAULT_SITE_SETTINGS;
    // No answer is coming: stop waiting for the mosaic.
    return answer === null ? { ...shown, hero_mosaic: null } : shown;
  }, [answer, initialPath, initialSettings, pathname]);

  useEffect(() => {
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    let active = true;

    void fetchPublicSiteSettings(apiBaseUrl, controller.signal).then((result) => {
      if (active) setAnswer(result);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch]);

  return (
    <AmbrosLayout
      siteSettings={siteSettings}
      currentGuamUrlOverride={currentGuamUrlOverride}
      apiBaseUrl={apiBaseUrl}
      skipRemoteFetch={skipRemoteFetch}
      initialAnnouncements={initialAnnouncements}
    >
      {/* One app-wide scroll policy: new pages start at the top, Back restores, #hash scrolls. */}
      <ScrollManager />
      <RouteMeta />
      {/* A page still downloading keeps the footer below the fold. */}
      <Suspense fallback={<div className="min-h-[var(--vh-stable)]" aria-busy="true" />}>
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                siteSettings={siteSettings}
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialEvents={initialEvents}
                currentGuamUrlOverride={currentGuamUrlOverride}
                reducedMotionOverride={reducedMotionOverride}
                initialHeroPhoto={initialHeroPhoto}
              />
            }
          />
          <Route
            path="/community"
            element={
              <CommunityPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialEvents={initialEvents}
              />
            }
          />
          <Route
            path="/events"
            element={
              <EventsPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialEvents={initialEvents}
              />
            }
          />
          <Route
            path="/events/:slug"
            element={
              <EventDetailPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialEventDetail={initialEventDetail}
              />
            }
          />
          <Route
            path="/current-guam"
            element={<CurrentGuamExternalRedirect overrideUrl={currentGuamUrlOverride} />}
          />
          <Route
            path="/about"
            element={
              <AboutPage
                siteSettings={siteSettings}
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                reducedMotionOverride={reducedMotionOverride}
              />
            }
          />
          <Route
            path="/brands"
            element={
              <BrandsDirectoryPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialCategories={initialBrandCategories}
                initialBrands={initialBrands}
              />
            }
          />
          <Route
            path="/brands/tobacco"
            element={
              <TobaccoDivisionPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialManufacturers={initialBrands}
              />
            }
          />
          <Route
            path="/brands/:slugOrCategory"
            element={
              <BrandSlugOrDivisionRoute
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialBrandCategories={initialBrandCategories}
                initialBrands={initialBrands}
                initialBrandDetail={initialBrandDetail}
              />
            }
          />
          <Route
            path="/oceania"
            element={
              <OceaniaDirectoryPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialBranches={initialBranches}
              />
            }
          />
          <Route
            path="/oceania/:slug"
            element={
              <BranchHubPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialBranch={initialBranch}
                initialJobs={initialBranchJobs}
                initialBrands={initialBrands}
              />
            }
          />
          <Route
            path="/careers"
            element={
              <CareersPage
                siteSettings={siteSettings}
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialJobs={initialJobs}
              />
            }
          />
          <Route
            path="/careers/:slug/apply"
            element={
              <JobApplyPage
                siteSettings={siteSettings}
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialJob={initialJob}
                turnstileSiteKey={turnstileSiteKeyOverride}
              />
            }
          />
          <Route
            path="/contact"
            element={
              <ContactPage
                apiBaseUrl={apiBaseUrl}
                skipRemoteFetch={skipRemoteFetch}
                initialBranches={initialBranches}
              />
            }
          />
          <Route path="/privacy" element={<PrivacyPage siteSettings={siteSettings} />} />
          <Route path="/terms" element={<TermsPage siteSettings={siteSettings} />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        <PageReady onReady={onReady} />
      </Suspense>
    </AmbrosLayout>
  );
}

export function App({
  prerendered = null,
  onReady,
}: {
  prerendered?: PrerenderData | null;
  onReady?: () => void;
}) {
  const initialSettings = useMemo(() => initialSettingsFrom(prerendered), [prerendered]);
  return (
    <BrowserRouter>
      <AmbrosAppRoutes
        initialSettings={initialSettings}
        initialPath={prerendered?.path}
        initialHeroPhoto={prerendered?.heroPhoto ?? null}
        onReady={onReady}
      />
    </BrowserRouter>
  );
}
