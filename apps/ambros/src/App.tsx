import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AmbrosLayout } from "./components/AmbrosLayout";
import type { PublicJobDetail, PublicJobSummary } from "./lib/careers";
import type { PublicAnnouncement, PublicBranch } from "./lib/oceania";
import {
  DEFAULT_SITE_SETTINGS,
  fetchPublicSiteSettings,
  type PublicSiteSettings,
} from "./lib/siteSettings";
import { BranchHubPage } from "./pages/BranchHubPage";
import { CareersPage } from "./pages/CareersPage";
import { CommunityPage } from "./pages/CommunityPage";
import { ContactPage } from "./pages/ContactPage";
import { CurrentGuamBridgePage } from "./pages/CurrentGuamBridgePage";
import { EventDetailPage } from "./pages/EventDetailPage";
import { EventsPage } from "./pages/EventsPage";
import { HomePage } from "./pages/HomePage";
import { JobApplyPage } from "./pages/JobApplyPage";
import { OceaniaDirectoryPage } from "./pages/OceaniaDirectoryPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { AboutStubPage, BrandsStubPage, TermsPage } from "./pages/SectionStubPages";

export interface AmbrosAppRoutesProps {
  initialSettings?: PublicSiteSettings;
  initialAnnouncements?: PublicAnnouncement[];
  initialBranches?: PublicBranch[];
  initialBranch?: PublicBranch | null;
  initialJobs?: PublicJobSummary[];
  initialJob?: PublicJobDetail | null;
  initialBranchJobs?: PublicJobSummary[];
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  currentGuamUrlOverride?: string | null;
  reducedMotionOverride?: boolean;
  turnstileSiteKeyOverride?: string;
}

export function AmbrosAppRoutes({
  initialSettings = DEFAULT_SITE_SETTINGS,
  initialAnnouncements,
  initialBranches,
  initialBranch,
  initialJobs,
  initialJob,
  initialBranchJobs,
  apiBaseUrl,
  skipRemoteFetch = false,
  currentGuamUrlOverride,
  reducedMotionOverride,
  turnstileSiteKeyOverride,
}: AmbrosAppRoutesProps) {
  const [siteSettings, setSiteSettings] = useState<PublicSiteSettings>(initialSettings);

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
      <Routes>
        <Route
          path="/"
          element={
            <HomePage
              siteSettings={siteSettings}
              apiBaseUrl={apiBaseUrl}
              skipRemoteFetch={skipRemoteFetch}
              currentGuamUrlOverride={currentGuamUrlOverride}
              reducedMotionOverride={reducedMotionOverride}
            />
          }
        />
        <Route
          path="/community"
          element={<CommunityPage apiBaseUrl={apiBaseUrl} skipRemoteFetch={skipRemoteFetch} />}
        />
        <Route
          path="/events"
          element={<EventsPage apiBaseUrl={apiBaseUrl} skipRemoteFetch={skipRemoteFetch} />}
        />
        <Route
          path="/events/:slug"
          element={
            <EventDetailPage
              siteSettings={siteSettings}
              apiBaseUrl={apiBaseUrl}
              skipRemoteFetch={skipRemoteFetch}
            />
          }
        />
        <Route
          path="/current-guam"
          element={<CurrentGuamBridgePage siteSettings={siteSettings} />}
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
        <Route path="/brands" element={<BrandsStubPage />} />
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
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AmbrosLayout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AmbrosAppRoutes />
    </BrowserRouter>
  );
}
