import type { ReactNode } from "react";
import type { PublicMediaAsset } from "../lib/siteSettings";
import { Reveal } from "./Reveal";

const GENERATIONS = [
  {
    num: "1949",
    title: "Ambrosio",
    body: "Opens Ambros in East Hagåtña with partners Vance O. Smith and Vicente Palomo.",
  },
  {
    num: "1973",
    title: "Frank and Joseph",
    body: "Ambrosio buys out his partners, and his sons take over the day-to-day work.",
  },
  {
    num: "Today",
    title: "Four generations",
    body: "Four generations of the Shimizu family have worked at Ambros, across four island companies.",
    red: true,
  },
] as const;

interface FounderStorySectionProps {
  founderMedia?: PublicMediaAsset | null;
  familyMedia?: PublicMediaAsset | null;
  /** Kept for compatibility: the generations row is always shown in v4. */
  showKeyFigures?: boolean;
  headingLevel?: "h2" | "h3";
  /** Rendered after the generations row (the p1.14 "Leadership today" row). */
  children?: ReactNode;
}

/**
 * "It started with Ambrosio." Founder portrait mounted as a print (paper mat, museum caption),
 * the 1986 family photo, and the generations as one ruled row (mockups-v4 #story).
 */
export function FounderStorySection({
  founderMedia = null,
  familyMedia = null,
  headingLevel = "h2",
  children,
}: FounderStorySectionProps) {
  const HeadingTag = headingLevel;
  const ItemHeadingTag = headingLevel === "h2" ? "h3" : "h4";

  return (
    <section id="story" aria-labelledby="founder-story-heading" className="section">
      <div className="wrap">
        <Reveal className="sec-head">
          <p className="kicker">Our story · Since 1949</p>
          <HeadingTag id="founder-story-heading" className="h2">
            It started with <em>Ambrosio</em>.
          </HeadingTag>
        </Reveal>

        <div className="story-grid">
          <Reveal as="figure" className="print founder">
            <div className="print-mat">
              {founderMedia?.url ? (
                <div className="archival">
                  <img
                    src={founderMedia.url}
                    alt="Ambrosio Torres Shimizu (1909–1988), co-founder of Ambros Inc."
                    width={350}
                    height={355}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              ) : (
                <div className="plate aspect-square" data-testid="founder-plate">
                  <span className="label">Est. August 1949</span>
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

          <Reveal className="story-body">
            <p className="pull">
              A tin shack in East Hagåtña, a 500-case shipment, and two days to sell it.
            </p>
            <p>
              Ambrosio Torres Shimizu co-founded Ambros on August 30, 1949, with Vance O. Smith and
              Vicente Palomo. In 1973 he bought out his partners, and his sons Frank and Joseph took
              over the day-to-day work.
            </p>
            <p>
              In 1998 the Guam Chamber of Commerce inducted him into the Guam Business Hall of Fame.
              Four generations of his family have worked at the company since.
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
          </Reveal>
        </div>

        <Reveal as="ol" className="gens">
          {GENERATIONS.map((gen) => (
            <li key={gen.num}>
              <span className={`num${"red" in gen && gen.red ? " red" : ""}`}>{gen.num}</span>
              <ItemHeadingTag className="h3">{gen.title}</ItemHeadingTag>
              <p>{gen.body}</p>
            </li>
          ))}
        </Reveal>
        {children}
      </div>
    </section>
  );
}
