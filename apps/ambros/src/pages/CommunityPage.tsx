import { Link } from "react-router-dom";
import { ArrowRight, HeartHandshake } from "lucide-react";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { isSignatureEvent, usePublicEvents } from "../lib/usePublicEvents";
import type { PublicCommunityInitiative, PublicEventItem } from "../lib/communityEvents";
import { usePageTitle } from "../lib/pageTitle";

export interface CommunityPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEvents?: PublicEventItem[];
  initialInitiatives?: PublicCommunityInitiative[];
}

export function CommunityPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialInitiatives,
  initialEvents,
}: CommunityPageProps) {
  usePageTitle("Community");
  const { events } = usePublicEvents({ apiBaseUrl, skipRemoteFetch, initialEvents });
  const hasSignatureEvents = events.some(isSignatureEvent);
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
          {/* The signature link loads after first paint, so it goes last, into a slot that holds its
              place until then (and stays empty without one): nothing before it moves. */}
          <div className="mt-7 flex flex-wrap gap-3" data-testid="community-ctas">
            <Link
              to="/contact?door=sponsorship#inquiry-form"
              className={
                hasSignatureEvents ? "ambros-btn ambros-btn--line" : "ambros-btn ambros-btn--red"
              }
            >
              Request sponsorship info
            </Link>
            {hasSignatureEvents ? (
              <Link to="/events?filter=signature" className="ambros-btn ambros-btn--red">
                <span>Explore signature events</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <span
                className="ambros-btn ambros-btn--red invisible"
                aria-hidden="true"
                data-testid="signature-cta-slot"
              >
                <span>Explore signature events</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </span>
            )}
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
