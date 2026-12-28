import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { telHref } from "@ambros/contact-links";
import {
  comparisonPhoto,
  DEFAULT_SITE_SETTINGS,
  type PublicSiteSettings,
} from "../lib/siteSettings";
import type { PublicEventItem } from "../lib/communityEvents";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { fetchPublicBranches, type PublicBranch } from "../lib/oceania";
import { fetchPublicJobs, type PublicJobSummary } from "../lib/careers";
import { COMPANY_BRANCH_SLUGS, COMPANY_KEYS, crestMapFromBranches } from "../lib/companies";
import { brandsDoorHeading, type BrandDivisionSlug } from "../lib/brands";
import type { PrerenderHeroPhoto } from "../lib/heroPrerender";
import { AmbrosCrestMark } from "../components/BrandMarks";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { FounderStorySection } from "../components/FounderStorySection";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import { LeadershipRow } from "../components/LeadershipRow";
import type { PublicLeadershipProfile } from "../lib/leadership";
import { MosaicHero, type MosaicHeroPhoto } from "../components/MosaicHero";
import { Reveal } from "../components/Reveal";
import { usePageTitle } from "../lib/pageTitle";
import { ThenNowSplit } from "../components/ThenNowSplit";

interface HomePageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEvents?: PublicEventItem[];
  initialMilestones?: PublicHistoryMilestone[];
  initialBranches?: PublicBranch[];
  initialJobs?: PublicJobSummary[];
  initialLeadership?: PublicLeadershipProfile[];
  currentGuamUrlOverride?: string | null;
  reducedMotionOverride?: boolean;
  /** The photo the build prerendered (already open-page safe); used only until the API answers. */
  initialHeroPhoto?: PrerenderHeroPhoto | null;
}

const DIVISIONS = [
  ["beer", "Beer & Seltzers"],
  ["wine", "Wine"],
  ["liquor", "Spirits & Liquor"],
  ["non-alcoholic", "Non-Alcoholic Beverages"],
  ["sweets-snacks", "Household & Family"],
  ["specialty-other", "Industrial Solutions"],
] as const satisfies ReadonlyArray<readonly [BrandDivisionSlug, string]>;

const START_HERE_DOORS = [
  {
    number: "01",
    title: "Become a customer",
    description: "Open a wholesale account for your store, bar, hotel or restaurant.",
    to: "/contact?door=new_account#inquiry-form",
  },
  {
    number: "02",
    title: "Brand partners",
    description: "Distribution, compliance and events across four island markets.",
    to: "/contact?door=brand_partner#inquiry-form",
  },
] as const;

/** The company (for its crest) whose island page a card links to. */
function companyKeyForSlug(slug: string) {
  return COMPANY_KEYS.find((key) => COMPANY_BRANCH_SLUGS[key] === slug) ?? null;
}

export function HomePage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialEvents,
  initialMilestones,
  initialBranches,
  initialJobs,
  initialLeadership,
  reducedMotionOverride,
  initialHeroPhoto = null,
}: HomePageProps) {
  const [branches, setBranches] = useState<PublicBranch[]>(initialBranches ?? []);
  const [jobs, setJobs] = useState<PublicJobSummary[]>(initialJobs ?? []);
  usePageTitle(undefined);
  // The comparison and its drag instructions need both photos.
  const [failedComparison, setFailedComparison] = useState<string | null>(null);
  const thenPhoto = comparisonPhoto(siteSettings.hero_then_media);
  const nowPhoto = comparisonPhoto(siteSettings.hero_now_media);

  // Staff choose the portrait on the Homepage screen.
  const founderMedia = siteSettings.founder_media ?? null;
  const headquarters = siteSettings.headquarters ?? null;
  const hqTel = telHref(headquarters?.phone);

  useEffect(() => {
    if (skipRemoteFetch || initialBranches) return;
    const controller = new AbortController();
    void fetchPublicBranches(apiBaseUrl, controller.signal).then((result) => {
      if (result.status === "ok") setBranches(result.branches);
    });
    return () => controller.abort();
  }, [apiBaseUrl, skipRemoteFetch, initialBranches]);

  useEffect(() => {
    if (skipRemoteFetch || initialJobs) return;
    const controller = new AbortController();
    void fetchPublicJobs({ baseUrl: apiBaseUrl, signal: controller.signal }).then((result) => {
      if (result.status === "ok") setJobs(result.jobs);
    });
    return () => controller.abort();
  }, [apiBaseUrl, skipRemoteFetch, initialJobs]);

  // Company crests: only what /api/v1/public/branches serves (open-page rule on the server).
  const crests = useMemo(() => crestMapFromBranches(branches), [branches]);

  // The settled hero photo is whatever the API says the target is. `target: null` means no
  // photo (empty frame), whatever the tile count. Until the API answers (still loading, or down),
  // the photo the build prerendered stays up; there is never a hardcoded fallback.
  const mosaic = skipRemoteFetch ? (siteSettings.hero_mosaic ?? null) : siteSettings.hero_mosaic;
  const target = mosaic?.target ?? null;
  const heroPhoto: MosaicHeroPhoto | null = useMemo(() => {
    if (!mosaic) return initialHeroPhoto;
    if (!target?.url) return null;
    return { url: target.url, alt: target.alt_text };
  }, [mosaic, target, initialHeroPhoto]);
  const doorPhoto = siteSettings.brands_door_media ?? null;
  const teamPhoto = siteSettings.team_media ?? null;

  const openJobs = jobs.slice(0, 4);

  return (
    <div>
      {/* 1. Mosaic hero */}
      <MosaicHero
        eyebrow={
          [
            "Ambros Inc. · Family-owned since 1949",
            "A Guam family business, founded 1949",
          ].includes(siteSettings.hero_eyebrow)
            ? DEFAULT_SITE_SETTINGS.hero_eyebrow
            : siteSettings.hero_eyebrow
        }
        headline={siteSettings.hero_headline}
        lede={
          siteSettings.hero_subheadline ===
          "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949."
            ? DEFAULT_SITE_SETTINGS.hero_subheadline
            : siteSettings.hero_subheadline
        }
        photo={heroPhoto}
        mosaic={mosaic}
        reducedMotionOverride={reducedMotionOverride}
        caption={siteSettings.hero_mosaic_caption ?? null}
      />

      {/* 2. Brands */}
      <section
        className={`door${doorPhoto?.url ? "" : " door--plain"}`}
        aria-labelledby="door-title"
        data-testid="brands-door"
      >
        {doorPhoto?.url ? <img src={doorPhoto.url} alt="" loading="lazy" decoding="async" /> : null}
        <Reveal className="wrap door-in">
          <p className="kicker">Our brands</p>
          <h2 className="h2" id="door-title">
            {brandsDoorHeading(siteSettings.brand_count)}
          </h2>
          {siteSettings.home_brand_names?.length ? (
            <p>{siteSettings.home_brand_names.join(", ")}</p>
          ) : null}
          <nav className="door-divisions" aria-label="Browse brands by division">
            {DIVISIONS.map(([slug, name]) => (
              <Link key={slug} to={`/brands?category=${slug}`}>
                {name} <span aria-hidden="true">→</span>
              </Link>
            ))}
          </nav>
        </Reveal>
      </section>

      {/* 3. Founder story */}
      <FounderStorySection founderMedia={founderMedia} preview>
        {/* Leadership today */}
        <LeadershipRow
          apiBaseUrl={apiBaseUrl}
          skipRemoteFetch={skipRemoteFetch}
          initialProfiles={initialLeadership}
        />
      </FounderStorySection>

      {thenPhoto &&
        nowPhoto &&
        thenPhoto.url !== nowPhoto.url &&
        failedComparison !== thenPhoto.url &&
        failedComparison !== nowPhoto.url && (
          <section className="section band" id="then-now" aria-labelledby="tn-title">
            <div className="wrap">
              <Reveal className="sec-head">
                <p className="kicker">Then and now</p>
                <h2 className="h2" id="tn-title" data-testid="then-now-heading">
                  {siteSettings.then_now_heading}
                </h2>
                <p className="lede">{siteSettings.then_now_lede}</p>
              </Reveal>
            </div>
            <div className="tn-wrap">
              <ThenNowSplit
                thenLabel={siteSettings.hero_then_label}
                nowLabel={siteSettings.hero_now_label}
                onPhotoError={setFailedComparison}
                thenMedia={thenPhoto}
                nowMedia={nowPhoto}
                reducedMotionOverride={reducedMotionOverride}
              />
              <div className="wrap tn-caps" data-testid="then-now-captions">
                <p>
                  <b>{siteSettings.then_caption_title}</b>
                  {siteSettings.then_caption_text}
                </p>
                <p>
                  <b>{siteSettings.now_caption_title}</b>
                  {siteSettings.now_caption_text}
                </p>
              </div>
            </div>
          </section>
        )}

      {/* 4. Heritage road */}
      <section className="section" id="road" aria-labelledby="heritage-road-heading">
        <HeritageRoadTimeline
          apiBaseUrl={apiBaseUrl}
          skipRemoteFetch={skipRemoteFetch}
          initialMilestones={initialMilestones}
          reducedMotionOverride={reducedMotionOverride}
          headingLevel="h2"
          compact
          eyebrow="The road"
          heading="Across the Pacific."
          crestMedia={crests}
        />
        <div className="wrap mt-4">
          <Link className="text-link text-link--cta" to="/about#road">
            Explore the full timeline <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>

      {/* 5. Four companies, one family (crests are the only marks on the homepage) */}
      <section className="section band" id="companies" aria-labelledby="co-title">
        <div className="wrap">
          <Reveal className="sec-head">
            <p className="kicker">Across the islands</p>
            <h2 className="h2" id="co-title">
              Four companies, one family.
            </h2>
          </Reveal>
          <Reveal as="ul" className="cos">
            {siteSettings.company_cards.map((company) => {
              const key = companyKeyForSlug(company.branch_slug);
              const crest = key ? crests[key] : undefined;
              return (
                <li
                  className="co"
                  key={company.branch_slug}
                  data-testid={`company-${company.branch_slug}`}
                >
                  <span className="co-crest">
                    {company.branch_slug === "guam-hq" ? (
                      <AmbrosCrestMark className="h-full w-full" />
                    ) : crest?.url ? (
                      <img src={crest.url} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="num text-[28px] text-kraft-ink" aria-hidden="true">
                        {company.name.slice(0, 1)}
                      </span>
                    )}
                  </span>
                  <h3 className="h3">{company.name}</h3>
                  {company.detail ? <p>{company.detail}</p> : null}
                  {company.label ? <p className="label">{company.label}</p> : null}
                  <Link
                    to={`/oceania/${company.branch_slug}`}
                    className="text-link text-link--cta co-link"
                  >
                    Visit {company.name} <span aria-hidden="true">→</span>
                  </Link>
                </li>
              );
            })}
          </Reveal>
        </div>
      </section>

      {/* 6. Community */}
      <CommunityImpactSection
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        initialEvents={initialEvents}
        compact
        showEventsPreview
      />

      {teamPhoto?.url ? (
        <Reveal as="figure" className="team">
          <img src={teamPhoto.url} alt={teamPhoto.alt_text} loading="lazy" decoding="async" />
          {siteSettings.team_media_caption?.trim() ? (
            <figcaption className="wrap">
              <span className="label">{siteSettings.team_media_caption.trim()}</span>
            </figcaption>
          ) : null}
        </Reveal>
      ) : null}

      {/* 7. Careers and contact */}
      <section className="section" aria-label="Careers and contact">
        <div className="wrap">
          <div className="cc">
            <Reveal className="cc-col" id="careers">
              <p className="kicker">Careers</p>
              <h2 className="h2">Build a career on the islands.</h2>
              <p>
                Warehouse, delivery, merchandising and office roles across Guam, Saipan, Palau and
                American Samoa.
              </p>
              {openJobs.length > 0 ? (
                <div className="jobs">
                  {openJobs.map((job) => (
                    <Link key={job.slug} className="card job" to={`/careers/${job.slug}/apply`}>
                      <div>
                        <b>{job.title}</b>
                        <span>
                          {[job.department, job.branch?.name ?? job.location_label]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      <span className="arr" aria-hidden="true">
                        →
                      </span>
                    </Link>
                  ))}
                </div>
              ) : null}
              <div className="actions">
                <Link className="btn btn-secondary" to="/careers">
                  See all openings{" "}
                  <span className="arr" aria-hidden="true">
                    →
                  </span>
                </Link>
              </div>
            </Reveal>
            <Reveal className="cc-col" id="contact">
              <p className="kicker">Contact</p>
              <h2 className="h2">Håfa adai. Come see us.</h2>
              <p>
                Questions about a product, an order or a sponsorship? Call the Harmon office or send
                us a message.
              </p>
              {/* The address and phone come from the Guam island record (admin: Islands). */}
              {headquarters ? (
                <dl className="contact-list" data-testid="home-contact-list">
                  {headquarters.address ? (
                    <div>
                      <dt>Visit</dt>
                      <dd className="whitespace-pre-line" data-testid="home-address">
                        {headquarters.address}
                      </dd>
                    </div>
                  ) : null}
                  {headquarters.phone ? (
                    <div>
                      <dt>Call</dt>
                      <dd>
                        {hqTel ? (
                          <a className="tap-row" href={hqTel} data-testid="home-phone-link">
                            {headquarters.phone}
                          </a>
                        ) : (
                          headquarters.phone
                        )}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
              <div className="actions">
                <Link className="btn btn-primary" to="/contact">
                  Send a message
                </Link>
              </div>
            </Reveal>
          </div>

          <nav aria-label="Start here" className="start-links">
            {START_HERE_DOORS.map((door) => (
              <Link key={door.number} to={door.to} className="start-link">
                <span className="num">{door.number}</span>
                <h3 className="h3">{door.title}</h3>
                <p>{door.description}</p>
                <span className="arr" aria-hidden="true">
                  →
                </span>
              </Link>
            ))}
          </nav>
        </div>
      </section>
    </div>
  );
}
