import { useEffect, useState } from "react";
import { ScrollManager } from "./components/ScrollManager";
import { BrowserRouter, Route, Routes, useParams } from "react-router-dom";
import { AmbrosLayout } from "./components/AmbrosLayout";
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
import { BrandDetailPage } from "./pages/BrandDetailPage";
import { BrandsDirectoryPage } from "./pages/BrandsDirectoryPage";
import { BranchHubPage } from "./pages/BranchHubPage";
import { CareersPage } from "./pages/CareersPage";
import { CommunityPage } from "./pages/CommunityPage";
import { ContactPage } from "./pages/ContactPage";
import { EventDetailPage } from "./pages/EventDetailPage";
import { EventsPage } from "./pages/EventsPage";
import { HomePage } from "./pages/HomePage";
import { JobApplyPage } from "./pages/JobApplyPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OceaniaDirectoryPage } from "./pages/OceaniaDirectoryPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { TobaccoDivisionPage } from "./pages/TobaccoDivisionPage";
import { AboutStubPage, TermsPage } from "./pages/SectionStubPages";
import type { PrerenderHeroPhoto } from "./lib/heroPrerender";
import { usePageTitle } from "./lib/pageTitle";

export interface AmbrosAppRoutesProps {
  initialSettings?: PublicSiteSettings;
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
  /** The settled hero photo the build prerendered (read from the DOM before React mounts). */
  initialHeroPhoto?: PrerenderHeroPhoto | null;
}

function BrandSlugOrDivisionRoute({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch,
  initialBrandCategories,
  initialBrands,
  initialBrandDetail,
}: {
  siteSettings: PublicSiteSettings;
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
        siteSettings={siteSettings}
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialManufacturers={initialBrands}
      />
    );
  }

  if (isBrandDivisionSlug(normalized)) {
    return (
      <BrandsDirectoryPage
        siteSettings={siteSettings}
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
      siteSettings={siteSettings}
      slugOverride={normalized}
      apiBaseUrl={apiBaseUrl}
      skipRemoteFetch={skipRemoteFetch}
      initialBrandDetail={initialBrandDetail}
    />
  );
}

function CurrentGuamExternalRedirect({ overrideUrl }: { overrideUrl?: string | null }) {
  const target = resolveCurrentGuamTarget(overrideUrl);
  usePageTitle("Current Guam (21+)");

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
        Redirecting to the standalone Current Guam (21+) experience…
      </p>
      <a href={target.href} target="_blank" rel="noopener noreferrer" className="ambros-btn">
        Open Current Guam (21+)
      </a>
    </div>
  );
}

export function AmbrosAppRoutes({
  initialSettings = DEFAULT_SITE_SETTINGS,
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
}: AmbrosAppRoutesProps) {
  const [siteSettings, setSiteSettings] = useState<PublicSiteSettings>(initialSettings);

  // Signals that React has mounted and run its effects (the age gate opens from an effect),
  // so tests and audits can tell the hydrated app from the prerendered HTML.
  useEffect(() => {
    document.documentElement.dataset.appReady = "true";
  }, []);

  useEffect(() => {
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    let active = true;

    void fetchPublicSiteSettings(apiBaseUrl, controller.signal).then((hydrated) => {
      if (active) {
        setSiteSettings(hydrated);
      }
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
          element={<CommunityPage apiBaseUrl={apiBaseUrl} skipRemoteFetch={skipRemoteFetch} />}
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
              siteSettings={siteSettings}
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
            <AboutStubPage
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
              siteSettings={siteSettings}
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
              siteSettings={siteSettings}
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
              siteSettings={siteSettings}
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
              siteSettings={siteSettings}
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
    </AmbrosLayout>
  );
}

export function App({ initialHeroPhoto = null }: { initialHeroPhoto?: PrerenderHeroPhoto | null }) {
  return (
    <BrowserRouter>
      <AmbrosAppRoutes initialHeroPhoto={initialHeroPhoto} />
    </BrowserRouter>
  );
}
