import { Link } from "react-router-dom";
import { ArrowUpRight, HeartHandshake } from "lucide-react";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import type { PublicCommunityInitiative } from "../lib/communityEvents";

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
  return (
    <div>
      <section
        aria-labelledby="community-page-heading"
        className="text-white py-14 sm:py-20"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <p
            className="ambros-display m-0 mb-3 inline-flex items-center gap-2 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            <HeartHandshake className="h-4 w-4" aria-hidden="true" />
            <span>Community &amp; Stewardship</span>
          </p>
          <h1
            id="community-page-heading"
            className="ambros-display m-0 max-w-[18ch] text-[clamp(2.5rem,6.5vw,5.2rem)] font-bold uppercase leading-[0.9] text-white"
          >
            Serving our islands beyond delivery
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="mt-5 max-w-[58ch] text-[17px] leading-[1.55] text-[#d8d5cf]">
            From i*recycle Guam&rsquo;s school recycling network to rapid typhoon water relief and
            veteran community partnerships, Ambros Inc. invests in the islands we call home.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/events" className="ambros-btn ambros-btn--red">
              <span>Explore Signature Events</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link to="/contact?door=sponsorship" className="ambros-btn ambros-btn--line-white">
              Request Sponsorship Info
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
