import type { PublicMediaAsset } from "../lib/siteSettings";

const KEY_FIGURES = [
  { value: "1949", label: "Founded in East Hagåtña with a 500-case first shipment" },
  { value: "1M+", label: "Cases shipped in 1982 — an international wholesaler first" },
  { value: "4", label: "Island companies across Guam, Saipan, Palau, and American Samoa" },
  { value: "97", label: "Beverage, household, and industrial brands distributed" },
] as const;

interface FounderStorySectionProps {
  founderMedia?: PublicMediaAsset | null;
  showKeyFigures?: boolean;
  headingLevel?: "h2" | "h3";
}

export function FounderStorySection({
  founderMedia = null,
  showKeyFigures = true,
  headingLevel = "h2",
}: FounderStorySectionProps) {
  const HeadingTag = headingLevel;

  return (
    <section
      id="founder-story"
      aria-labelledby="founder-story-heading"
      className="bg-white py-14 sm:py-20"
    >
      <div className="ambros-wrap">
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-14">
          {/* Museum-mounted founder portrait (or dignified archival plate when offline) */}
          <figure className="m-0 flex flex-col items-center rounded-[2px] border border-[#e4e2dd] bg-[#eceae4] p-6 sm:p-8">
            {founderMedia?.url ? (
              <div className="w-full max-w-[200px] sm:max-w-[260px] overflow-hidden border-[6px] border-white bg-white shadow-[0_1px_2px_rgba(0,0,0,0.16),0_10px_24px_-12px_rgba(0,0,0,0.28)]">
                <img
                  src={founderMedia.url}
                  alt="Ambrosio Torres Shimizu (1909–1988), co-founder of Ambros Inc."
                  className="block w-full h-auto object-contain"
                  loading="lazy"
                />
              </div>
            ) : (
              <div className="flex aspect-square w-full max-w-[200px] sm:max-w-[240px] flex-col items-center justify-center border-[6px] border-white bg-[#181817] p-6 text-center text-white shadow-[0_1px_2px_rgba(0,0,0,0.16),0_10px_24px_-12px_rgba(0,0,0,0.28)]">
                <span
                  className="ambros-display text-[12px] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  Est. August 1949
                </span>
                <p className="ambros-display m-0 mt-2 text-[2rem] font-bold uppercase leading-[0.95]">
                  Ambrosio T. Shimizu
                </p>
                <span className="mt-2 text-[12.5px] text-[#b9b6b0]">1909–1988 · Co-Founder</span>
              </div>
            )}

            <figcaption className="mt-4 text-center text-[13px] leading-[1.4] text-[#5f5c57]">
              <strong className="font-semibold text-[#121212]">Ambrosio Torres Shimizu</strong>{" "}
              (1909–1988), co&#8209;founder.
            </figcaption>
          </figure>

          {/* Family Origin Narrative (flex-col gap prevents Tailwind v4 :where(space-y) vs m-0 collision) */}
          <div className="flex flex-col gap-5">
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
                <span>Our Founder</span>
              </p>
              <HeadingTag
                id="founder-story-heading"
                className="ambros-display text-[clamp(2.1rem,5vw,3.8rem)] font-bold uppercase leading-[0.96] text-[#121212]"
              >
                It started with Ambrosio<span style={{ color: "var(--ambros-crimson)" }}>.</span>
              </HeadingTag>
            </div>

            <div className="flex flex-col gap-4 max-w-[58ch] text-[16.5px] leading-[1.65] text-[#3a3835]">
              <p>
                In 1949, Ambrosio T. Shimizu and partners Vance O. Smith and Vicente Palomo opened
                Ambros in a tin shack in East Hagåtña. The company&rsquo;s first shipment was 500
                cases.
              </p>
              <p>
                In 1973, Ambrosio bought out his partners and his sons Frank and Joseph took over
                day-to-day operations. Four generations of the Shimizu family have worked at Ambros
                since.
              </p>
              <p>
                Today, Ambros and its sister companies — MarPac in Saipan, Shimbros in Palau, and
                SoPac in American Samoa — serve communities across the Pacific from our Harmon
                headquarters, proudly family-owned and veteran-owned.
              </p>
            </div>

            {/* Verified Generations Line */}
            <div className="grid grid-cols-1 gap-3 border-t border-[#e4e2dd] pt-5 sm:grid-cols-3">
              <div>
                <span
                  className="ambros-display block text-[12px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  1st Generation · 1949
                </span>
                <span className="mt-1 block text-[14.5px] font-medium text-[#121212]">
                  Ambrosio T. Shimizu
                </span>
              </div>
              <div className="sm:border-l sm:border-[#e4e2dd] sm:pl-4">
                <span
                  className="ambros-display block text-[12px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  2nd Generation · 1973
                </span>
                <span className="mt-1 block text-[14.5px] font-medium text-[#121212]">
                  Frank &amp; Joseph Shimizu
                </span>
              </div>
              <div className="sm:border-l sm:border-[#e4e2dd] sm:pl-4">
                <span
                  className="ambros-display block text-[12px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  Today · Harmon HQ
                </span>
                <span className="mt-1 block text-[14.5px] font-medium text-[#121212]">
                  Four Generations Serving Oceania
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 4 Key Figures Strip (moved out of the hero onto crisp architectural hairlines) */}
        {showKeyFigures ? (
          <div className="mt-12 sm:mt-16 grid grid-cols-2 gap-y-7 border-t-[2px] border-[#121212] pt-8 lg:grid-cols-4">
            {KEY_FIGURES.map((figure, idx) => (
              <div
                key={figure.value}
                className={`${idx > 0 ? "lg:border-l lg:border-[#e4e2dd] lg:pl-6" : ""} ${
                  idx % 2 === 1 ? "border-l border-[#e4e2dd] pl-5 lg:pl-6" : "pr-4 lg:pr-0"
                }`}
              >
                <b className="ambros-display block text-[clamp(2.3rem,4.4vw,3.8rem)] font-bold leading-[0.9] tracking-[-0.01em] tabular-nums text-[#121212]">
                  {figure.value}
                </b>
                <span className="mt-2 block max-w-[24ch] text-[14px] leading-[1.45] text-[#5f5c57]">
                  {figure.label}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
