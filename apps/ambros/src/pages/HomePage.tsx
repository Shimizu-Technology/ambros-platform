import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Compass, ShieldCheck } from "lucide-react";
import { CURRENT_GUAM_PALETTE } from "@ambros/ui-tokens";
import { resolveCurrentGuamTarget, type PublicSiteSettings } from "../lib/siteSettings";
import type { PublicEventItem } from "../lib/communityEvents";
import { CurrentGuamWordmark } from "../components/BrandMarks";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import { ThenNowSplit } from "../components/ThenNowSplit";

interface HomePageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEvents?: PublicEventItem[];
  currentGuamUrlOverride?: string | null;
  reducedMotionOverride?: boolean;
}

function renderStyledHeadline(headline: string): ReactNode {
  const token = "1949.";
  const index = headline.indexOf(token);
  if (index !== -1) {
    const before = headline.slice(0, index);
    const after = headline.slice(index + token.length).trimStart();
    return (
      <>
        {before}
        <span style={{ color: "var(--ambros-crimson)" }}>{token}</span>
        {after ? (
          <>
            <br />
            {after}
          </>
        ) : null}
      </>
    );
  }

  if (headline.endsWith(".")) {
    return (
      <>
        {headline.slice(0, -1)}
        <span style={{ color: "var(--ambros-crimson)" }}>.</span>
      </>
    );
  }

  return headline;
}

const INSTANT_DOORS = [
  {
    number: "01",
    title: "Become a Customer",
    description: "Open a wholesale account for your store, bar, hotel, or restaurant.",
    to: "/contact?door=new_account",
  },
  {
    number: "02",
    title: "Explore Careers",
    description:
      "Open roles across operations, merchandising, and marketing. Apply online or by PDF.",
    to: "/careers",
  },
  {
    number: "03",
    title: "Brand Partners",
    description:
      "Wholesale distribution, compliance stewardship, and events across four island markets.",
    to: "/contact?door=brand_partner",
  },
] as const;

const KEY_FIGURES = [
  { value: "1949", label: "Founded in Guam with a single 500-case shipment" },
  { value: "1M+", label: "Cases shipped in 1982 — an international wholesaler milestone" },
  { value: "4", label: "Oceania island companies serving Guam, Saipan, Palau, and American Samoa" },
  { value: "97", label: "Brands distributed across seven wholesale divisions" },
] as const;

const OCEANIA_TERRITORIES = [
  {
    island: "Guam",
    company: "Ambros Inc. · HQ",
    established: "EST. 1949",
    summary: "Harmon headquarters serving Guam and regional Micronesia.",
  },
  {
    island: "Saipan",
    company: "MarPac Inc.",
    established: "EST. 1974",
    summary:
      "Serving Saipan, Tinian, and Rota across the Commonwealth of the Northern Mariana Islands.",
  },
  {
    island: "Palau",
    company: "Shimbros International",
    established: "EST. 1990",
    summary: "Island-wide wholesale distribution headquartered in Koror, Republic of Palau.",
  },
  {
    island: "Am. Samoa",
    company: "SoPac Inc.",
    established: "EST. 2014",
    summary: "Serving Tutuila and the South Pacific from Tafuna, American Samoa.",
  },
] as const;

export function HomePage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialEvents,
  currentGuamUrlOverride,
  reducedMotionOverride,
}: HomePageProps) {
  const currentGuam = resolveCurrentGuamTarget(currentGuamUrlOverride);

  return (
    <div>
      {/* Direction B High-Contrast Matte-Black Hero */}
      <section
        aria-labelledby="ambros-hero-heading"
        className="text-white pt-10 sm:pt-16"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <div className="grid grid-cols-1 gap-6 sm:gap-9">
            <div>
              <p className="ambros-display m-0 mb-5 flex flex-wrap items-center gap-3 text-[13.5px] font-semibold uppercase tracking-[0.18em] text-[#b9b6b0]">
                <span
                  className="inline-block h-1.5 w-1.5 shrink-0"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
                <span>{siteSettings.hero_eyebrow}</span>
              </p>

              <h1
                id="ambros-hero-heading"
                className="ambros-display m-0 text-[clamp(2.85rem,8vw,7.1rem)] font-bold uppercase leading-[0.88] tracking-[-0.01em] text-white"
              >
                {renderStyledHeadline(siteSettings.hero_headline)}
              </h1>
            </div>

            <div className="grid grid-cols-1 items-end gap-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-14">
              <p className="m-0 text-[17.5px] leading-[1.55] text-[#d8d5cf]">
                {siteSettings.hero_subheadline}
              </p>

              <div className="flex flex-wrap gap-3 lg:justify-end">
                <Link
                  to="/contact?door=new_account"
                  className="ambros-btn ambros-btn--red flex-1 sm:flex-none"
                >
                  Become a Customer
                </Link>
                <Link
                  to="/careers"
                  className="ambros-btn ambros-btn--line-white flex-1 sm:flex-none"
                >
                  Explore Careers
                </Link>
              </div>
            </div>
          </div>

          {/* Interactive Draggable Then/Now Split */}
          <ThenNowSplit
            thenLabel={siteSettings.hero_then_label}
            nowLabel={siteSettings.hero_now_label}
            thenMedia={siteSettings.hero_then_media}
            nowMedia={siteSettings.hero_now_media}
            reducedMotionOverride={reducedMotionOverride}
          />

          {/* 3 Instant Homepage Doors */}
          <nav
            aria-label="Start here"
            className="mt-10 sm:mt-14 grid grid-cols-1 border-t border-white/25 md:grid-cols-3"
          >
            {INSTANT_DOORS.map((door, idx) => (
              <Link
                key={door.number}
                to={door.to}
                className={`ambros-door group relative flex flex-col gap-2.5 py-7 text-white no-underline ${
                  idx < INSTANT_DOORS.length - 1
                    ? "border-b border-white/15 md:border-b-0 md:border-r md:pr-7 md:mr-7"
                    : ""
                }`}
              >
                <span
                  className="ambros-display text-[15px] font-semibold tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  {door.number}
                </span>
                <h2 className="ambros-display m-0 pr-8 text-[clamp(1.75rem,2.7vw,2.35rem)] font-bold uppercase leading-[0.95] text-white">
                  {door.title}
                </h2>
                <p className="m-0 max-w-[32ch] text-[15.5px] leading-[1.5] text-[#b9b6b0]">
                  {door.description}
                </p>
                <ArrowUpRight
                  className="ambros-door-arrow absolute top-7 right-0 md:right-7 h-5 w-5 text-white"
                  aria-hidden="true"
                />
              </Link>
            ))}
          </nav>

          {/* 4 Industrial Figures Strip */}
          <div className="mt-10 sm:mt-14 grid grid-cols-2 gap-y-7 border-t border-white/15 py-8 pb-14 sm:pb-20 lg:grid-cols-4">
            {KEY_FIGURES.map((figure, idx) => (
              <div
                key={figure.value}
                className={`${idx > 0 ? "lg:border-l lg:border-white/15 lg:pl-6" : ""} ${
                  idx % 2 === 1 ? "border-l border-white/15 pl-5 lg:pl-6" : "pr-4 lg:pr-0"
                }`}
              >
                <b className="ambros-display block text-[clamp(2.4rem,4.6vw,4.1rem)] font-bold leading-[0.9] tracking-[-0.01em] tabular-nums text-white">
                  {figure.value}
                </b>
                <span className="mt-2.5 block max-w-[22ch] text-[14.5px] leading-[1.4] text-[#b9b6b0]">
                  {figure.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Heritage & Portfolio Anchor Teaser (ready for p1.05–p1.07 live modules) */}
      <section
        id="heritage-anchor"
        aria-labelledby="heritage-teaser-heading"
        className="bg-white py-16 sm:py-24"
      >
        <div className="ambros-wrap">
          <div className="flex flex-wrap items-end justify-between gap-6 mb-10 sm:mb-12">
            <div>
              <p
                className="ambros-display m-0 mb-3 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
                style={{ color: "var(--ambros-crimson)" }}
              >
                Generations Serving Oceania
              </p>
              <h2
                id="heritage-teaser-heading"
                className="ambros-display m-0 text-[clamp(2.3rem,5.4vw,4.4rem)] font-bold uppercase leading-[0.92] text-[#121212]"
              >
                Four companies.
                <br />
                One family<span style={{ color: "var(--ambros-crimson)" }}>.</span>
              </h2>
            </div>
            <div className="max-w-[44ch] space-y-4">
              <p className="m-0 text-[17px] leading-[1.55] text-[#5f5c57]">
                Headquartered in Harmon, Guam with sister companies across Saipan, Palau, and
                American Samoa — plus wholesale reach into Yap, Pohnpei, Chuuk, Kosrae, and Majuro.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link to="/about" className="ambros-btn ambros-btn--line">
                  Our Heritage
                </Link>
                <Link to="/brands" className="ambros-btn ambros-btn--line">
                  Explore Brands
                </Link>
              </div>
            </div>
          </div>

          <div className="mb-12 sm:mb-16">
            <HeritageRoadTimeline
              apiBaseUrl={apiBaseUrl}
              skipRemoteFetch={skipRemoteFetch}
              reducedMotionOverride={reducedMotionOverride}
              headingLevel="h3"
            />
          </div>

          <div
            className="grid grid-cols-1 border-t-[3px] border-[#121212] sm:grid-cols-2 lg:grid-cols-4"
            id="oceania-anchor"
          >
            {OCEANIA_TERRITORIES.map((territory, idx) => (
              <article
                key={territory.island}
                className={`flex flex-col gap-2.5 py-6 ${
                  idx < OCEANIA_TERRITORIES.length - 1
                    ? "border-b border-[#e4e2dd] lg:border-b-0 lg:border-r lg:pr-6 lg:mr-6"
                    : ""
                }`}
              >
                <div className="flex items-center justify-between text-[13px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57] ambros-display">
                  <span className="inline-flex items-center gap-1.5">
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    {territory.company}
                  </span>
                  <span>{territory.established}</span>
                </div>
                <h3 className="ambros-display m-0 text-[clamp(1.8rem,2.6vw,2.4rem)] font-bold uppercase leading-[0.95] text-[#121212]">
                  {territory.island}
                </h3>
                <p className="m-0 text-[15px] leading-[1.5] text-[#5f5c57]">{territory.summary}</p>
                <div className="mt-auto pt-2">
                  <Link
                    to="/oceania"
                    className="ambros-display inline-flex items-center gap-1 text-[14px] font-semibold uppercase tracking-[0.1em] text-[#121212] no-underline border-b border-[#e22526] pb-0.5"
                  >
                    Branch details
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Community Impact & Signature Events */}
      <CommunityImpactSection
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialEvents={initialEvents}
        compact
        showEventsPreview
      />

      {/* Pre-Footer Text-and-Logo-Only Current Guam Card (ZERO alcohol imagery!) */}
      <section
        aria-labelledby="current-guam-card-heading"
        className="border-t py-14 sm:py-20"
        style={{
          backgroundColor: "var(--ambros-stone)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        <div className="ambros-wrap">
          <div
            data-testid="current-guam-prefooter-card"
            className="grid grid-cols-1 items-center gap-8 rounded-[2px] border border-[#121212]/15 bg-white p-7 sm:p-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <CurrentGuamWordmark className="h-11 w-auto" tone="dark" />
                <span
                  className="inline-flex items-center gap-1.5 rounded-[2px] px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] ambros-display"
                  style={{
                    backgroundColor: CURRENT_GUAM_PALETTE.mint,
                    color: CURRENT_GUAM_PALETTE.charcoal,
                    border: `1px solid ${CURRENT_GUAM_PALETTE.teal}`,
                  }}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {siteSettings.responsible_drinking_notice}
                </span>
              </div>

              <h2
                id="current-guam-card-heading"
                className="ambros-display m-0 text-[clamp(1.75rem,3.2vw,2.6rem)] font-bold uppercase leading-[0.98] text-[#121212]"
              >
                Looking for Guam events, giveaways &amp; 12-pack rewards?
              </h2>
              <p className="m-0 max-w-[54ch] text-[16px] leading-[1.55] text-[#5f5c57]">
                {siteSettings.current_guam_bridge_copy}
              </p>
            </div>

            <div className="flex flex-col items-start gap-3 lg:items-end">
              {currentGuam.isExternal ? (
                <a
                  href={currentGuam.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ambros-btn w-full sm:w-auto"
                >
                  <span>Explore Current Guam</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
              ) : (
                <Link to={currentGuam.href} className="ambros-btn w-full sm:w-auto">
                  <span>Explore Current Guam</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
              <p className="m-0 text-[13px] text-[#5f5c57]">
                Adults 21+ only · Dedicated consumer experience
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
