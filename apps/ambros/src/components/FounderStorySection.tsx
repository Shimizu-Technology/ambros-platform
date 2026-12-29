import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import type { PublicMediaAsset } from "../lib/siteSettings";
import { Reveal } from "./Reveal";

interface FounderStorySectionProps {
  founderMedia?: PublicMediaAsset | null;
  familyMedia?: PublicMediaAsset | null;
  preview?: boolean;
  children?: ReactNode;
}

function StoryBody({ preview, children }: { preview: boolean; children: ReactNode }) {
  return (
    <Reveal className="story-body">
      {preview ? (
        <>
          <p className="pull">Four generations of the family have worked at Ambros.</p>
          <Link className="text-link text-link--cta justify-self-start" to="/about#story">
            Read the full story
          </Link>
        </>
      ) : (
        children
      )}
    </Reveal>
  );
}

export function FounderStorySection({
  founderMedia = null,
  familyMedia = null,
  preview = false,
  children,
}: FounderStorySectionProps) {
  return (
    <section id="story" aria-labelledby="founder-story-heading" className="section">
      <div className="wrap">
        <Reveal className="sec-head">
          <p className="kicker">Our story</p>
          <h2 id="founder-story-heading" className="h2">
            It started with <em>Ambrosio</em>.
          </h2>
        </Reveal>

        <div className="story-grid">
          <Reveal as="figure" className="print founder">
            <div className="print-mat">
              {founderMedia?.url ? (
                <div className="archival">
                  <img
                    src={founderMedia.url}
                    alt={founderMedia.alt_text}
                    width={350}
                    height={355}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              ) : (
                <div className="plate aspect-square" data-testid="founder-plate">
                  <span className="label">Co-founder</span>
                  <strong className="plate-big">Ambrosio</strong>
                  <span className="plate-small">Ambrosio Torres Shimizu, 1909–1988</span>
                </div>
              )}
            </div>
            <figcaption className="print-cap">
              <b>Ambrosio Torres Shimizu</b>
              <span>1909–1988 · Founder</span>
              <span className="label">From the family archive</span>
            </figcaption>
          </Reveal>

          <StoryBody preview={preview}>
            <p className="pull">
              From a tin shack in East Hagåtña, the first 500 cases sold out in two days.
            </p>
            <p>
              Ambrosio Torres Shimizu co-founded Ambros on August 30, 1949, with Vance O. Smith and
              Vicente Palomo. In 1973 he bought out his partners, and his sons Frank and Joseph took
              over the day-to-day work.
            </p>
            <p>
              In 1998 the Guam Chamber of Commerce inducted him into the Guam Business Hall of Fame.
              Four generations of his family have worked at the company.
            </p>
            {familyMedia?.url ? (
              <figure className="print family">
                <div className="print-mat">
                  <div className="archival">
                    <img
                      src={familyMedia.url}
                      alt={familyMedia.alt_text}
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                </div>
                <figcaption className="print-cap">
                  <b>1986</b>
                  <span>Joe, Paul and Frank Shimizu with their father, Ambrosio.</span>
                </figcaption>
              </figure>
            ) : null}
          </StoryBody>
        </div>

        {children}
      </div>
    </section>
  );
}
