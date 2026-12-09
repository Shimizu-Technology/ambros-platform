import { Link } from "react-router-dom";
import { ArrowRight, HeartHandshake } from "lucide-react";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import type { PublicCommunityInitiative } from "../lib/communityEvents";
import { usePageTitle } from "../lib/pageTitle";

export interface CommunityPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialInitiatives?: PublicCommunityInitiative[];
}

export function CommunityPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialInitiatives,
}: CommunityPageProps) {
  usePageTitle("Community");
  return (
    <div>
      <section aria-labelledby="community-page-heading" className="page-band text-ink">
        <div className="ambros-wrap">
          <p
            className="ambros-display m-0 mb-3 inline-flex items-center gap-2 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--red-ink)" }}
          >
            <HeartHandshake className="h-4 w-4" aria-hidden="true" />
            <span>Community &amp; Stewardship</span>
          </p>
          <h1
            id="community-page-heading"
            className="ambros-display m-0 max-w-[18ch] text-[clamp(2.5rem,6.5vw,5.2rem)] font-bold uppercase leading-[0.9] text-ink"
          >
            Serving our islands beyond delivery.
          </h1>
          <p className="mt-5 max-w-[58ch] text-[17px] leading-[1.55] text-ink-2">
            From i*recycle Guam&rsquo;s school recycling network to rapid typhoon water relief and
            veteran community partnerships, Ambros Inc. invests in the islands we call home.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/events" className="ambros-btn ambros-btn--red">
              <span>Explore signature events</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/contact?door=sponsorship#inquiry-form"
              className="ambros-btn ambros-btn--line"
            >
              Request sponsorship info
            </Link>
          </div>
        </div>
      </section>

      <CommunityImpactSection
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialInitiatives={initialInitiatives}
        compact={false}
        showEventsPreview={false}
      />
    </div>
  );
}
