import { useCallback, useState } from "react";
import { AwardPlaque } from "../components/ArchivalMediaFrame";
import { FounderStorySection } from "../components/FounderStorySection";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import type { PublicMediaAsset, PublicSiteSettings } from "../lib/siteSettings";

interface SubpageShellProps {
  eyebrow: string;
  title: string;
  summary: string;
  children?: React.ReactNode;
}

const HERITAGE_HONORS = [
  {
    year: "1984",
    organization: "Anheuser-Busch International",
    title: "Export Wholesaler of the Year",
  },
  {
    year: "1998",
    organization: "Guam Chamber of Commerce",
    title: "Business Hall of Fame · Ambrosio T. Shimizu",
  },
  {
    year: "2008",
    organization: "Kimberly-Clark Consumer",
    title: "Highest Sales Performance",
  },
  {
    year: "2008",
    organization: "Wente Family Vineyards",
    title: "Exporter of the Year",
  },
  {
    year: "2010",
    organization: "Kimberly-Clark Professional",
    title: "Outstanding Contribution",
  },
  {
    year: "2011",
    organization: "Wente Family Vineyards",
    title: "Exporter of the Year",
  },
] as const;

function SubpageShell({ eyebrow, title, summary, children }: SubpageShellProps) {
  return (
    <div className="bg-white py-10 sm:py-16">
      <div className="ambros-wrap">
        <div className="flex max-w-4xl flex-col gap-6">
          <div className="flex flex-col gap-3 border-b border-[#e4e2dd] pb-8">
            <p
              className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <span>{eyebrow}</span>
            </p>
            <h1 className="ambros-display text-[clamp(2.3rem,5.4vw,4.2rem)] font-bold uppercase leading-[0.94] text-[#121212]">
              {title}
              <span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h1>
            <p className="max-w-[58ch] text-[17px] leading-[1.6] text-[#5f5c57]">{summary}</p>
          </div>

          {children}
        </div>
      </div>
    </div>
  );
}

export function AboutStubPage({
  apiBaseUrl,
  skipRemoteFetch,
  initialMilestones,
  reducedMotionOverride,
}: {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialMilestones?: PublicHistoryMilestone[];
  reducedMotionOverride?: boolean;
} = {}) {
  const [founderMedia, setFounderMedia] = useState<PublicMediaAsset | null>(() => {
    const founderMilestone = initialMilestones?.find(
      (m) =>
        m.era_slug.toLowerCase().includes("1949") ||
        (m.media?.object_key ?? "").toLowerCase().includes("ambrosio"),
    );
    return founderMilestone?.media ?? null;
  });

  const handleMilestonesLoaded = useCallback((loaded: PublicHistoryMilestone[]) => {
    const founderMilestone = loaded.find(
      (m) =>
        m.era_slug.toLowerCase().includes("1949") ||
        (m.media?.object_key ?? "").toLowerCase().includes("ambrosio"),
    );
    setFounderMedia(founderMilestone?.media ?? null);
  }, []);

  return (
    <div>
      {/* Obsidian Heritage Header Band (unified with /oceania and /community) */}
      <section
        aria-labelledby="about-heritage-heading"
        className="text-white py-12 sm:py-20"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <p className="ambros-display m-0 mb-3 flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em] text-[#b9b6b0]">
            <span
              className="inline-block h-[2px] w-4 shrink-0"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
              aria-hidden="true"
            />
            <span>Our Story · Est. 1949</span>
          </p>
          <h1
            id="about-heritage-heading"
            className="ambros-display m-0 max-w-[16ch] text-[clamp(2.5rem,6.5vw,5rem)] font-bold uppercase leading-[0.92] text-white"
          >
            Generations serving Oceania
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="mt-5 max-w-[58ch] text-[17px] leading-[1.6] text-[#d8d5cf]">
            From a tin shack in East Hagåtña in August 1949 to our Harmon headquarters and four
            Pacific island companies today — the story of Ambrosio T. Shimizu and four generations
            of family stewardship.
          </p>
        </div>
      </section>

      {/* Founding Family Story */}
      <FounderStorySection founderMedia={founderMedia} showKeyFigures headingLevel="h2" />

      {/* Full-Width Guam Village Route & Heritage Delivery Timeline */}
      <section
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
            onMilestonesLoaded={handleMilestonesLoaded}
            reducedMotionOverride={reducedMotionOverride}
            headingLevel="h2"
          />
        </div>
      </section>

      {/* Recognition & Honors Row (Typographic AwardPlaques — never cropped PNGs) */}
      <section
        aria-labelledby="heritage-recognition-heading"
        className="border-t bg-white py-14 sm:py-20"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <div className="ambros-wrap space-y-8">
          <div className="space-y-2.5">
            <p
              className="ambros-display m-0 flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <span>Recognition</span>
            </p>
            <h2
              id="heritage-recognition-heading"
              className="ambros-display m-0 text-[clamp(2rem,4.5vw,3.4rem)] font-bold uppercase leading-[0.94] text-[#121212]"
            >
              Milestones of trust<span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {HERITAGE_HONORS.map((honor) => (
              <AwardPlaque
                key={`${honor.year}-${honor.organization}`}
                year={honor.year}
                organization={honor.organization}
                title={honor.title}
              />
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

export function TermsPage({ siteSettings }: { siteSettings: PublicSiteSettings }) {
  return (
    <SubpageShell
      eyebrow="Legal & Responsible Marketing"
      title="Terms of Use"
      summary={siteSettings.responsible_drinking_notice}
    >
      <div className="whitespace-pre-line rounded-[2px] border border-[#e4e2dd] bg-white p-6 text-[15.5px] leading-[1.65] text-[#2a2927]">
        {siteSettings.terms_markdown}
      </div>
    </SubpageShell>
  );
}
