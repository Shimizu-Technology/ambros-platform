import { useCallback, useState } from "react";
import { RichText } from "@ambros/rich-text";
import { AwardPlaque } from "../components/ArchivalMediaFrame";
import { FounderStorySection } from "../components/FounderStorySection";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import type { PublicMediaAsset, PublicSiteSettings } from "../lib/siteSettings";
import { usePageTitle } from "../lib/pageTitle";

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
  usePageTitle(title);
  return (
    <div className="page-top pb-10 sm:pb-16">
      <div className="ambros-wrap">
        <div className="flex max-w-4xl flex-col gap-6">
          <div className="flex flex-col gap-3 border-b border-line pb-8">
            <p
              className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--red-ink)" }}
                aria-hidden="true"
              />
              <span>{eyebrow}</span>
            </p>
            <h1 className="ambros-display text-[clamp(2.3rem,5.4vw,4.2rem)] font-bold uppercase leading-[0.94] text-ink">
              {title}.
            </h1>
            <p className="max-w-[58ch] text-[17px] leading-[1.6] text-ink-2">{summary}</p>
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

  usePageTitle("Our story");

  return (
    <div>
      {/* About hero: the brand line on the left; on desktop the story summary and the network
          fill the right half instead of leaving it empty. */}
      <section aria-labelledby="about-heritage-heading" className="page-band text-ink">
        <div className="ambros-wrap grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-end lg:gap-14">
          <div>
            <p className="ambros-display m-0 mb-3 flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em] text-kraft-ink">
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--red-ink)" }}
                aria-hidden="true"
              />
              <span>About Ambros Inc.</span>
            </p>
            <h1
              id="about-heritage-heading"
              className="ambros-display m-0 max-w-[16ch] text-[clamp(2.5rem,6.5vw,5rem)] font-bold uppercase leading-[0.92] text-ink"
            >
              Generations serving Micronesia.
            </h1>
          </div>
          <div className="grid gap-4 lg:border-l lg:border-line lg:pl-10">
            <p className="m-0 max-w-[58ch] text-[17px] leading-[1.6] text-ink-2">
              From a tin shack in East Hagåtña in August 1949 to our headquarters in Harmon
              Industrial Park, the story of Ambrosio T. Shimizu and four generations of family
              stewardship.
            </p>
            <p className="m-0 max-w-[58ch] text-[15.5px] leading-[1.6] text-ink-2">
              Today we are four island companies across the Pacific: Guam, Saipan, Palau and
              American Samoa.
            </p>
          </div>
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
        className="border-t bg-mat py-14 sm:py-20"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <div className="ambros-wrap space-y-8">
          <div className="space-y-2.5">
            <p
              className="ambros-display m-0 flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--red-ink)" }}
                aria-hidden="true"
              />
              <span>Recognition</span>
            </p>
            <h2
              id="heritage-recognition-heading"
              className="ambros-display m-0 text-[clamp(2rem,4.5vw,3.4rem)] font-bold uppercase leading-[0.94] text-ink"
            >
              Milestones of trust.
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
      <RichText
        markdown={siteSettings.terms_markdown}
        preset="full"
        className="rich-text rounded-[10px] border border-line bg-mat p-6 text-[15.5px] leading-[1.65] text-ink"
        data-testid="terms-body"
      />
    </SubpageShell>
  );
}
