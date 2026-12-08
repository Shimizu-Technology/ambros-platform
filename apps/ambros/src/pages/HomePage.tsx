import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import type { PublicSiteSettings, PublicMediaAsset } from "../lib/siteSettings";
import type { PublicEventItem } from "../lib/communityEvents";
import {
  fetchPublicHistoryMilestones,
  type PublicHistoryMilestone,
} from "../lib/historyMilestones";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { FounderStorySection } from "../components/FounderStorySection";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import { ThenNowSplit } from "../components/ThenNowSplit";

interface HomePageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEvents?: PublicEventItem[];
  initialMilestones?: PublicHistoryMilestone[];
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

const OCEANIA_TERRITORIES = [
  {
    slug: "guam-hq",
    island: "Guam",
    company: "Ambros Inc. · HQ",
    established: "EST. 1949",
    summary: "Harmon headquarters serving Guam and regional Micronesia export lanes.",
  },
  {
    slug: "saipan-marpac",
    island: "Saipan",
    company: "MarPac Inc.",
    established: "EST. 1974",
    summary:
      "Serving Saipan, Tinian, and Rota across the Commonwealth of the Northern Mariana Islands.",
  },
  {
    slug: "palau-shimbros",
    island: "Palau",
    company: "Shimbros International",
    established: "EST. 1990",
    summary:
      "Island-wide wholesale distribution headquartered in Malakal, Koror, Republic of Palau.",
  },
  {
    slug: "american-samoa-sopac",
    island: "Am. Samoa",
    company: "SoPac Inc.",
    established: "EST. 2014",
    summary: "Serving Tutuila and the South Pacific from Tafuna Industrial Park, Pago Pago.",
  },
] as const;

const PRODUCT_DIVISIONS = [
  { slug: "beer", name: "Beer & Seltzers", regulated: true },
  { slug: "wine", name: "Wine", regulated: true },
  { slug: "liquor", name: "Spirits & Liquor", regulated: true },
  { slug: "non-alcoholic", name: "Non-Alcoholic Beverages", regulated: false },
  { slug: "sweets-snacks", name: "Household & Family", regulated: false },
  { slug: "specialty-other", name: "Industrial Solutions", regulated: false },
  { slug: "tobacco", name: "Tobacco (Corporate)", regulated: true },
] as const;

const WORK_WITH_AMBROS_DOORS = [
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

export function HomePage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialEvents,
  initialMilestones,
  reducedMotionOverride,
}: HomePageProps) {
  const [founderMedia, setFounderMedia] = useState<PublicMediaAsset | null>(() => {
    const founderMilestone = initialMilestones?.find((m) =>
      m.era_slug.toLowerCase().includes("1949"),
    );
    return founderMilestone?.media ?? null;
  });

  // Extract Ambrosio's archival portrait from the public milestones API when hydrated live
  useEffect(() => {
    if (skipRemoteFetch || initialMilestones !== undefined) return;
    const controller = new AbortController();
    let active = true;

    void fetchPublicHistoryMilestones(apiBaseUrl, controller.signal).then((result) => {
      if (!active || !result.ok) return;
      const founderMilestone = result.milestones.find(
        (m) =>
          m.era_slug.toLowerCase().includes("1949") ||
          (m.media?.object_key ?? "").toLowerCase().includes("ambrosio"),
      );
      if (founderMilestone?.media?.url) {
        setFounderMedia(founderMilestone.media);
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialMilestones]);

  return (
    <div>
      {/* 1. Heritage-First Matte-Obsidian Hero + Exterior Then/Now Split */}
      <section
        aria-labelledby="ambros-hero-heading"
        className="text-white pt-8 pb-10 sm:pt-12 sm:pb-16 lg:pt-14 lg:pb-[72px]"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <div className="grid grid-cols-1 items-center gap-7 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
            {/* Story-first editorial lead */}
            <div>
              <p className="ambros-display m-0 mb-3.5 flex items-center gap-2.5 text-[12px] sm:text-[13px] font-semibold uppercase tracking-[0.16em] text-[#b9b6b0]">
                <span
                  className="inline-block h-[2px] w-4 shrink-0"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
                <span>{siteSettings.hero_eyebrow}</span>
              </p>

              <h1
                id="ambros-hero-heading"
                className="ambros-display m-0 text-[clamp(2.45rem,9.6vw,4.15rem)] font-bold uppercase leading-[1.14] tracking-[-0.005em] text-white"
              >
                {renderStyledHeadline(siteSettings.hero_headline)}
              </h1>

              <p className="m-0 mt-4 max-w-[44ch] text-[16.5px] sm:text-[17.5px] leading-[1.55] text-[#d8d5cf]">
                {siteSettings.hero_subheadline}
              </p>

              {/* Balanced single-line heritage-first CTA pair (zero wrapping down to 360px) */}
              <div className="mt-6 grid grid-cols-2 gap-3 max-[359px]:grid-cols-1 sm:flex sm:flex-wrap">
                <Link
                  to="/about"
                  className="ambros-btn ambros-btn--red min-h-[50px] w-full sm:w-auto"
                >
                  Our Story
                </Link>
                <Link
                  to="/brands"
                  className="ambros-btn ambros-btn--line-white min-h-[50px] w-full sm:w-auto"
                >
                  Explore Brands
                </Link>
              </div>
            </div>

            {/* Interactive 4:3 Exterior Then/Now Comparison (Tamuning 1960s vs. Harmon HQ Today) */}
            <ThenNowSplit
              thenLabel={siteSettings.hero_then_label}
              nowLabel={siteSettings.hero_now_label}
              thenMedia={siteSettings.hero_then_media}
              nowMedia={siteSettings.hero_now_media}
              reducedMotionOverride={reducedMotionOverride}
              className="mt-0"
            />
          </div>
        </div>
      </section>

      {/* 2. Founding Family Story — Ambrosio T. Shimizu + 4 Key Figures */}
      <FounderStorySection founderMedia={founderMedia} showKeyFigures headingLevel="h2" />

      {/* 3. Heritage Route — Guam Village Map + Grounded Delivery Truck + Milestones */}
      <section
        id="heritage-anchor"
        aria-labelledby="heritage-road-heading"
        className="border-t py-14 sm:py-20"
        style={{
          backgroundColor: "var(--ambros-stone)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        <div className="ambros-wrap">
          <HeritageRoadTimeline
            apiBaseUrl={apiBaseUrl}
            skipRemoteFetch={skipRemoteFetch}
            initialMilestones={initialMilestones}
            reducedMotionOverride={reducedMotionOverride}
            headingLevel="h2"
          />
        </div>
      </section>

      {/* 4. Four Companies. One Family. — Oceania Island Hubs */}
      <section
        id="oceania-anchor"
        aria-labelledby="oceania-heading"
        className="border-t bg-white py-14 sm:py-20"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <div className="ambros-wrap">
          <div className="mb-10 flex flex-col items-start justify-between gap-5 lg:flex-row lg:items-end">
            <div className="flex flex-col gap-2.5">
              <p
                className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
                style={{ color: "var(--ambros-crimson)" }}
              >
                <span
                  className="inline-block h-[2px] w-4 shrink-0"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
                <span>Generations Serving Oceania</span>
              </p>
              <h2
                id="oceania-heading"
                className="ambros-display text-[clamp(2.1rem,4.8vw,3.9rem)] font-bold uppercase leading-[0.96] text-[#121212]"
              >
                Four companies. One family
                <span style={{ color: "var(--ambros-crimson)" }}>.</span>
              </h2>
            </div>

            <p className="m-0 max-w-[46ch] text-[16px] leading-[1.58] text-[#5f5c57]">
              Headquartered in Harmon, Guam with sister companies in Saipan, Palau, and American
              Samoa — plus export consolidation into Yap, Pohnpei, Chuuk, Kosrae, and Majuro.
            </p>
          </div>

          <div className="grid grid-cols-1 border-t-[3px] border-[#121212] sm:grid-cols-2 lg:grid-cols-4">
            {OCEANIA_TERRITORIES.map((territory, idx) => (
              <article
                key={territory.slug}
                className={`flex flex-col gap-2.5 py-6 ${
                  idx < OCEANIA_TERRITORIES.length - 1
                    ? "border-b border-[#e4e2dd] lg:border-b-0 lg:border-r lg:pr-6 lg:mr-6"
                    : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57] ambros-display">
                  <span>{territory.company}</span>
                  <span className="tabular-nums text-[#8c8880]">{territory.established}</span>
                </div>
                <h3 className="ambros-display m-0 text-[clamp(1.75rem,2.4vw,2.25rem)] font-bold uppercase leading-[0.96] text-[#121212]">
                  {territory.island}
                </h3>
                <p className="m-0 text-[15px] leading-[1.55] text-[#4d4a45]">{territory.summary}</p>
                <div className="mt-auto pt-3">
                  <Link
                    to={`/oceania/${territory.slug}`}
                    className="ambros-display inline-flex items-center gap-1 border-b border-[#e22526] pb-0.5 text-[13.5px] font-semibold uppercase tracking-[0.1em] text-[#121212] no-underline hover:text-[#e22526]"
                  >
                    <span>Branch details</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Our Products — Text-Only Seven Wholesale Divisions (100% Q5-Safe) */}
      <section
        id="products-anchor"
        aria-labelledby="products-heading"
        className="text-white py-14 sm:py-20"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <div className="mb-8 flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
            <div className="flex flex-col gap-2.5">
              <p className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em] text-[#b9b6b0]">
                <span
                  className="inline-block h-[2px] w-4 shrink-0"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
                <span>Our Products · 97 Brands</span>
              </p>
              <h2
                id="products-heading"
                className="ambros-display text-[clamp(2rem,4.6vw,3.6rem)] font-bold uppercase leading-[0.96] text-white"
              >
                Seven wholesale divisions
                <span style={{ color: "var(--ambros-crimson)" }}>.</span>
              </h2>
            </div>

            <Link to="/brands" className="ambros-btn ambros-btn--red w-full sm:w-auto">
              <span>Explore All Brands</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PRODUCT_DIVISIONS.map((division) => (
              <Link
                key={division.slug}
                to={`/brands/${division.slug}`}
                className="ambros-press group flex items-center justify-between gap-3 rounded-[2px] border border-white/15 bg-white/[0.03] px-4 py-4 text-white no-underline hover:border-[#e22526] hover:bg-white/[0.06]"
              >
                <span className="ambros-display text-[17px] font-semibold uppercase tracking-[0.06em]">
                  {division.name}
                </span>
                <span className="inline-flex shrink-0 items-center gap-2">
                  {division.regulated ? (
                    <span className="ambros-display inline-flex items-center gap-1 rounded-[2px] border border-white/25 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#d8d5cf]">
                      <ShieldCheck className="h-3 w-3 text-[#e22526]" aria-hidden="true" />
                      21+
                    </span>
                  ) : null}
                  <ArrowUpRight
                    className="h-4 w-4 text-[#9b9891] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white"
                    aria-hidden="true"
                  />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Giving Back to the Islands — Community Stewardship & Open Events */}
      <CommunityImpactSection
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialEvents={initialEvents}
        compact
        showEventsPreview
      />

      {/* 7. Work With Ambros — Three Institutional Doors (placed after story & trust) */}
      <section
        id="work-with-ambros"
        aria-labelledby="work-with-ambros-heading"
        className="border-t bg-white py-14 sm:py-20"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <div className="ambros-wrap">
          <div className="mb-8 flex flex-col gap-2.5">
            <p
              className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <span>Work With Ambros</span>
            </p>
            <h2
              id="work-with-ambros-heading"
              className="ambros-display text-[clamp(2rem,4.6vw,3.6rem)] font-bold uppercase leading-[0.96] text-[#121212]"
            >
              Partner with our island team
              <span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h2>
          </div>

          <nav
            aria-label="Start here"
            className="grid grid-cols-1 border-t-[3px] border-[#121212] md:grid-cols-3"
          >
            {WORK_WITH_AMBROS_DOORS.map((door, idx) => (
              <Link
                key={door.number}
                to={door.to}
                className={`ambros-door group relative flex flex-col gap-2.5 py-7 text-[#121212] no-underline ${
                  idx < WORK_WITH_AMBROS_DOORS.length - 1
                    ? "border-b border-[#e4e2dd] md:border-b-0 md:border-r md:pr-7 md:mr-7"
                    : ""
                }`}
              >
                <span
                  className="ambros-display text-[14px] font-semibold tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  {door.number}
                </span>
                <h3 className="ambros-display m-0 pr-8 text-[clamp(1.65rem,2.5vw,2.2rem)] font-bold uppercase leading-[0.96] text-[#121212]">
                  {door.title}
                </h3>
                <p className="m-0 max-w-[32ch] text-[15.5px] leading-[1.55] text-[#5f5c57]">
                  {door.description}
                </p>
                <ArrowUpRight
                  className="ambros-door-arrow absolute top-7 right-0 md:right-7 h-5 w-5 text-[#121212]"
                  aria-hidden="true"
                />
              </Link>
            ))}
          </nav>
        </div>
      </section>
    </div>
  );
}
