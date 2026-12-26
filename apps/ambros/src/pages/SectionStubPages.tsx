import { Link } from "react-router-dom";
import { AwardPlaque } from "../components/ArchivalMediaFrame";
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
  // The founder portrait is picked by staff on the Homepage screen (the same photo as the homepage).
  const founderMedia = siteSettings?.founder_media ?? null;

  usePageTitle("Our story");

  return (
    <div>
      <section aria-labelledby="about-heritage-heading" className="page-band text-ink">
        <div className="wrap">
          <div className="flex flex-wrap items-center gap-8">
            {founderMedia?.url && (
              <figure className="print m-0 w-36 sm:w-48">
                <div className="print-mat">
                  <img src={founderMedia.url} alt={founderMedia.alt_text} />
                </div>
              </figure>
            )}
            <div className="grid min-w-0 flex-1 basis-80 justify-items-start gap-4">
              <p className="kicker">About Ambros Inc.</p>
              <h1 id="about-heritage-heading" className="h1">
                Generations serving Micronesia.
              </h1>
              <p className="lede">
                Ambros began in East Hagåtña in 1949. Follow the truck from our first stop on Guam
                to our island companies today.
              </p>
              <Link className="text-link text-link--cta" to="/oceania">
                Meet the island companies →
              </Link>
            </div>
          </div>
          <LeadershipRow
            apiBaseUrl={apiBaseUrl}
            skipRemoteFetch={skipRemoteFetch}
            headingLevel="h2"
          />
        </div>
      </section>

      <section className="section" aria-labelledby="heritage-road-heading">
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
              className="ambros-display m-0 text-[clamp(2rem,4.5vw,3.4rem)] font-bold uppercase leading-[1.06] text-ink"
            >
              Awards and honors.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
