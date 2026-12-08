import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { AmbrosLayout } from "./components/AmbrosLayout";
import {
  isBrandDivisionSlug,
  type PublicBrandCategory,
  type PublicBrandDetailResponse,
  type PublicBrandItem,
} from "./lib/brands";
import type { PublicAnnouncement, PublicBranch } from "./lib/oceania";
import {
  DEFAULT_SITE_SETTINGS,
  fetchPublicSiteSettings,
  type PublicSiteSettings,
} from "./lib/siteSettings";
import { BrandDetailPage } from "./pages/BrandDetailPage";
import { BrandsDirectoryPage } from "./pages/BrandsDirectoryPage";
import { BranchHubPage } from "./pages/BranchHubPage";
import { CommunityPage } from "./pages/CommunityPage";
import { ContactPage } from "./pages/ContactPage";
import { CurrentGuamBridgePage } from "./pages/CurrentGuamBridgePage";
import { EventDetailPage } from "./pages/EventDetailPage";
import { EventsPage } from "./pages/EventsPage";
import { HomePage } from "./pages/HomePage";
import { OceaniaDirectoryPage } from "./pages/OceaniaDirectoryPage";
import { TobaccoDivisionPage } from "./pages/TobaccoDivisionPage";
import { AboutStubPage, CareersStubPage, PrivacyPage, TermsPage } from "./pages/SectionStubPages";

export interface AmbrosAppRoutesProps {
  initialSettings?: PublicSiteSettings;
  initialAnnouncements?: PublicAnnouncement[];
  initialBranches?: PublicBranch[];
  initialBranch?: PublicBranch | null;
  initialBrandCategories?: PublicBrandCategory[];
  initialBrands?: PublicBrandItem[];
  initialBrandDetail?: PublicBrandDetailResponse | null;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  currentGuamUrlOverride?: string | null;
  reducedMotionOverride?: boolean;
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

export function AmbrosAppRoutes({
  initialSettings = DEFAULT_SITE_SETTINGS,
  initialAnnouncements,
  initialBranches,
  initialBranch,
  initialBrandCategories,
  initialBrands,
  initialBrandDetail,
  apiBaseUrl,
  skipRemoteFetch = false,
  currentGuamUrlOverride,
  reducedMotionOverride,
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
              initialBrands={initialBrands}
            />
          }
        />
        <Route path="/careers" element={<CareersStubPage siteSettings={siteSettings} />} />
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
