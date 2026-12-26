import { Link } from "react-router-dom";
import { AwardPlaque } from "../components/ArchivalMediaFrame";
import { FounderStorySection } from "../components/FounderStorySection";
import { LeadershipRow } from "../components/LeadershipRow";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import type { PublicSiteSettings } from "../lib/siteSettings";
import { usePageTitle } from "../lib/pageTitle";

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
] as const;

export function AboutStubPage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch,
  initialMilestones,
  reducedMotionOverride,
}: {
  siteSettings?: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialMilestones?: PublicHistoryMilestone[];
  reducedMotionOverride?: boolean;
}) {
  usePageTitle("Our story");

  return (
    <div>
      <section aria-labelledby="about-heritage-heading" className="page-band text-ink">
        <div className="wrap">
          <div className="grid justify-items-start gap-4">
            <p className="kicker">About Ambros Inc.</p>
            <h1 id="about-heritage-heading" className="h1">
              From a tin shack in 1949 to four island companies.
            </h1>
            <p className="lede">
              Follow the truck from our first stop on Guam to our island companies today.
            </p>
            <Link className="text-link text-link--cta" to="/oceania">
              Meet the island companies →
            </Link>
          </div>
        </div>
      </section>
      <FounderStorySection
        founderMedia={siteSettings?.founder_media}
        familyMedia={siteSettings?.founder_family_media}
      >
        <LeadershipRow
          apiBaseUrl={apiBaseUrl}
          skipRemoteFetch={skipRemoteFetch}
          headingLevel="h2"
        />
      </FounderStorySection>

      <section id="road" className="section" aria-labelledby="heritage-road-heading">
        <HeritageRoadTimeline
          apiBaseUrl={apiBaseUrl}
          skipRemoteFetch={skipRemoteFetch}
          initialMilestones={initialMilestones}
          reducedMotionOverride={reducedMotionOverride}
          headingLevel="h2"
        />
      </section>

      {/* Recognition & Honors Row (Typographic AwardPlaques — never cropped PNGs) */}
      <section
        aria-labelledby="heritage-recognition-heading"
        className="border-t bg-mat py-14 sm:py-20"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <div className="ambros-wrap space-y-8">
          <div className="grid gap-3">
            <p className="kicker">Recognition</p>
            <h2 id="heritage-recognition-heading" className="h2">
              Awards and honors.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
