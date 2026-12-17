import { matchPath } from "react-router-dom";
import { lazyPage } from "../lib/lazyPage";

// One chunk per page, so a visitor downloads the page they opened and not all sixteen.

export const HomePage = lazyPage(async () => (await import("./HomePage")).HomePage);
export const AboutPage = lazyPage(async () => (await import("./SectionStubPages")).AboutStubPage);
export const BrandsDirectoryPage = lazyPage(
  async () => (await import("./BrandsDirectoryPage")).BrandsDirectoryPage,
);
export const BrandDetailPage = lazyPage(
  async () => (await import("./BrandDetailPage")).BrandDetailPage,
);
export const TobaccoDivisionPage = lazyPage(
  async () => (await import("./TobaccoDivisionPage")).TobaccoDivisionPage,
);
export const OceaniaDirectoryPage = lazyPage(
  async () => (await import("./OceaniaDirectoryPage")).OceaniaDirectoryPage,
);
export const BranchHubPage = lazyPage(async () => (await import("./BranchHubPage")).BranchHubPage);
export const CareersPage = lazyPage(async () => (await import("./CareersPage")).CareersPage);
export const JobApplyPage = lazyPage(async () => (await import("./JobApplyPage")).JobApplyPage);
export const CommunityPage = lazyPage(async () => (await import("./CommunityPage")).CommunityPage);
export const EventsPage = lazyPage(async () => (await import("./EventsPage")).EventsPage);
export const EventDetailPage = lazyPage(
  async () => (await import("./EventDetailPage")).EventDetailPage,
);
export const ContactPage = lazyPage(async () => (await import("./ContactPage")).ContactPage);
export const PrivacyPage = lazyPage(async () => (await import("./PrivacyPage")).PrivacyPage);
export const TermsPage = lazyPage(async () => (await import("./TermsPage")).TermsPage);
export const NotFoundPage = lazyPage(async () => (await import("./NotFoundPage")).NotFoundPage);

/** The page chunks each route opens with. App.tsx holds the routes themselves. */
const PAGES_BY_ROUTE: readonly {
  pattern: string;
  pages: readonly { preload: () => Promise<void> }[];
}[] = [
  { pattern: "/", pages: [HomePage] },
  { pattern: "/about", pages: [AboutPage] },
  { pattern: "/brands", pages: [BrandsDirectoryPage] },
  { pattern: "/brands/tobacco", pages: [TobaccoDivisionPage] },
  { pattern: "/brands/:slug", pages: [BrandDetailPage, BrandsDirectoryPage] },
  { pattern: "/oceania", pages: [OceaniaDirectoryPage] },
  { pattern: "/oceania/:slug", pages: [BranchHubPage] },
  { pattern: "/careers", pages: [CareersPage] },
  { pattern: "/careers/:slug/apply", pages: [JobApplyPage] },
  { pattern: "/community", pages: [CommunityPage] },
  { pattern: "/events", pages: [EventsPage] },
  { pattern: "/events/:slug", pages: [EventDetailPage] },
  { pattern: "/contact", pages: [ContactPage] },
  { pattern: "/privacy", pages: [PrivacyPage] },
  { pattern: "/terms", pages: [TermsPage] },
  { pattern: "/current-guam", pages: [] },
  { pattern: "*", pages: [NotFoundPage] },
];

export async function preloadPageFor(pathname: string): Promise<void> {
  const route = PAGES_BY_ROUTE.find(({ pattern }) => matchPath(pattern, pathname));
  await Promise.all((route?.pages ?? []).map((page) => page.preload()));
}

export async function preloadAllPages(): Promise<void> {
  await Promise.all(PAGES_BY_ROUTE.flatMap(({ pages }) => pages.map((page) => page.preload())));
}
