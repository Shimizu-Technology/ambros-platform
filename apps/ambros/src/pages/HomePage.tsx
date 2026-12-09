import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { PublicSiteSettings, PublicMediaAsset } from "../lib/siteSettings";
import type { PublicEventItem } from "../lib/communityEvents";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { fetchPublicBranches, type PublicBranch } from "../lib/oceania";
import { fetchPublicJobs, type PublicJobSummary } from "../lib/careers";
import { BRANDS_DOOR_PHOTO, HERO_PHOTO, TEAM_PHOTO, mediaUrl } from "../lib/media";
import { AmbrosCrestMark } from "../components/BrandMarks";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { FounderStorySection } from "../components/FounderStorySection";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import { MosaicHero, type MosaicHeroPhoto } from "../components/MosaicHero";
import { Reveal } from "../components/Reveal";
import { ThenNowSplit } from "../components/ThenNowSplit";

interface HomePageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEvents?: PublicEventItem[];
  initialMilestones?: PublicHistoryMilestone[];
  initialBranches?: PublicBranch[];
  initialJobs?: PublicJobSummary[];
  currentGuamUrlOverride?: string | null;
  reducedMotionOverride?: boolean;
}

const COMPANIES = [
  {
    slug: "guam-hq",
    name: "Ambros Inc.",
    detail: "Guam headquarters, Harmon",
    label: "Guam · since 1949",
  },
  {
    slug: "saipan-marpac",
    name: "MarPac",
    detail: "Marianas Pacific Distributors",
    label: "Saipan, Tinian & Rota · since 1974",
  },
  {
    slug: "palau-shimbros",
    name: "Shimbros",
    detail: "Shimbros International",
    label: "Koror, Palau · since 1990",
  },
  {
    slug: "american-samoa-sopac",
    name: "SoPac",
    detail: "South Pacific Distributors",
    label: "Pago Pago, American Samoa · since 2014",
  },
] as const;

const START_HERE_DOORS = [
  {
    number: "01",
    title: "Become a Customer",
    description: "Open a wholesale account for your store, bar, hotel or restaurant.",
    to: "/contact?door=new_account",
  },
  {
    number: "02",
    title: "Explore Careers",
    description: "Warehouse, delivery, merchandising and office roles. Apply online or by PDF.",
    to: "/careers",
  },
  {
    number: "03",
    title: "Brand Partners",
    description: "Distribution, compliance and events across four island markets.",
    to: "/contact?door=brand_partner",
  },
] as const;

function findFounderMedia(milestones: PublicHistoryMilestone[] | undefined) {
  return (
    milestones?.find(
      (m) =>
        m.era_slug.toLowerCase().includes("1949") ||
        (m.media?.object_key ?? "").toLowerCase().includes("ambrosio"),
    )?.media ?? null
  );
}

function findFamilyMedia(milestones: PublicHistoryMilestone[] | undefined) {
  return (
    milestones?.find((m) =>
      /1986|busch-shimizu|shimizu-family/.test(
        `${m.era_slug} ${m.media?.object_key ?? ""}`.toLowerCase(),
      ),
    )?.media ?? null
  );
}

export function HomePage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialEvents,
  initialMilestones,
  initialBranches,
  initialJobs,
  reducedMotionOverride,
}: HomePageProps) {
  const [founderMedia, setFounderMedia] = useState<PublicMediaAsset | null>(() =>
    findFounderMedia(initialMilestones),
  );
  const [familyMedia, setFamilyMedia] = useState<PublicMediaAsset | null>(() =>
    findFamilyMedia(initialMilestones),
  );
  const [branches, setBranches] = useState<PublicBranch[]>(initialBranches ?? []);
  const [jobs, setJobs] = useState<PublicJobSummary[]>(initialJobs ?? []);

  // Founder portrait and the 1986 family print come from the road's single milestones fetch.
  const handleMilestonesLoaded = useCallback((loaded: PublicHistoryMilestone[]) => {
    setFounderMedia(findFounderMedia(loaded));
    setFamilyMedia(findFamilyMedia(loaded));
  }, []);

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

  const crestBySlug = useMemo(() => {
    const map = new Map<string, PublicMediaAsset>();
    for (const branch of branches) {
      if (branch.crest_media?.url) map.set(branch.slug, branch.crest_media);
    }
    return map;
  }, [branches]);

  // The settled hero photo: the admin-chosen mosaic target, else the built-in Harmon photo.
  const mosaic = skipRemoteFetch ? (siteSettings.hero_mosaic ?? null) : siteSettings.hero_mosaic;
  const target = mosaic?.target ?? null;
  const heroPhoto: MosaicHeroPhoto | null = useMemo(() => {
    if (target?.url) {
      const isBuiltIn = target.object_key === HERO_PHOTO.objectKey;
      return {
        url: target.url,
        alt: target.alt_text || HERO_PHOTO.alt,
        width: isBuiltIn ? HERO_PHOTO.width : 0,
        height: isBuiltIn ? HERO_PHOTO.height : 0,
      };
    }
    // An API that answered with no open-safe target photo keeps the frame empty instead of
    // falling back to a photo it may have just filtered out.
    if (mosaic && mosaic.target === null && mosaic.tiles.length > 0) return null;
    return {
      url: mediaUrl(HERO_PHOTO.objectKey),
      alt: HERO_PHOTO.alt,
      width: HERO_PHOTO.width,
      height: HERO_PHOTO.height,
    };
  }, [mosaic, target]);

  const openJobs = jobs.slice(0, 4);

  return (
    <div>
      {/* 1. Mosaic hero */}
      <MosaicHero
        eyebrow={siteSettings.hero_eyebrow}
        headline={siteSettings.hero_headline}
        lede={siteSettings.hero_subheadline}
        photo={heroPhoto}
        mosaic={mosaic}
        reducedMotionOverride={reducedMotionOverride}
      />

      {/* 2. Founder story */}
      <FounderStorySection
        founderMedia={founderMedia}
        familyMedia={familyMedia}
        headingLevel="h2"
      />

      {/* 3. Full-width then/now split */}
      <section className="section band" id="then-now" aria-labelledby="tn-title">
        <div className="wrap">
          <Reveal className="sec-head">
            <p className="kicker">Then and now</p>
            <h2 className="h2" id="tn-title">
              Same family. New address.
            </h2>
            <p className="lede">
              Drag across the photo. On the left, the Ypao Road warehouse the team rebuilt after
              Typhoon Karen. On the right, the Harmon headquarters, opened in 2014.
            </p>
          </Reveal>
        </div>
        <div className="tn-wrap">
          <ThenNowSplit
            thenLabel={siteSettings.hero_then_label}
            nowLabel={siteSettings.hero_now_label}
            thenMedia={siteSettings.hero_then_media}
            nowMedia={siteSettings.hero_now_media}
            reducedMotionOverride={reducedMotionOverride}
          />
          <div className="wrap tn-caps">
            <p>
              <b>Then · Ypao Road, Tamuning</b>The warehouse rebuilt after Super Typhoon Karen in
              1962.
            </p>
            <p>
              <b>Now · Harmon Industrial Park</b>The 60,000 sq ft headquarters, opened in 2014.
            </p>
          </div>
        </div>
      </section>

      {/* 4. Heritage road */}
      <section className="section" id="road" aria-labelledby="heritage-road-heading">
        <HeritageRoadTimeline
          apiBaseUrl={apiBaseUrl}
          skipRemoteFetch={skipRemoteFetch}
          initialMilestones={initialMilestones}
          onMilestonesLoaded={handleMilestonesLoaded}
          reducedMotionOverride={reducedMotionOverride}
          headingLevel="h2"
        />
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
            {COMPANIES.map((company) => {
              const crest = crestBySlug.get(company.slug);
              return (
                <li className="co" key={company.slug} data-testid={`company-${company.slug}`}>
                  <span className="co-crest">
                    {company.slug === "guam-hq" ? (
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
                  <p>{company.detail}</p>
                  <p className="label">{company.label}</p>
                  <Link to={`/oceania/${company.slug}`} className="text-link co-link">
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

      {/* 7. One brands door (no logos) */}
      <section className="door" aria-labelledby="door-title">
        <img
          src={mediaUrl(BRANDS_DOOR_PHOTO.objectKey)}
          alt={BRANDS_DOOR_PHOTO.alt}
          width={BRANDS_DOOR_PHOTO.width}
          height={BRANDS_DOOR_PHOTO.height}
          loading="lazy"
          decoding="async"
        />
        <Reveal className="wrap door-in">
          <p className="kicker">Our brands</p>
          <h2 className="h2" id="door-title">
            97 brands. Seven divisions.
          </h2>
          <p>
            Beverages, household goods and industrial supplies, for stores, restaurants and
            businesses across the islands.
          </p>
          <div className="actions">
            <Link className="btn btn-primary" to="/brands">
              See our brands{" "}
              <span className="arr" aria-hidden="true">
                →
              </span>
            </Link>
          </div>
        </Reveal>
      </section>

      <Reveal as="figure" className="team">
        <img
          src={mediaUrl(TEAM_PHOTO.objectKey)}
          alt={TEAM_PHOTO.alt}
          width={TEAM_PHOTO.width}
          height={TEAM_PHOTO.height}
          loading="lazy"
          decoding="async"
        />
        <figcaption className="wrap">
          <span className="label">
            Ambros managers and family at the Harmon headquarters · 2019
          </span>
        </figcaption>
      </Reveal>

      {/* 8. Careers and contact, with the three doors */}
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
              <dl className="contact-list">
                <div>
                  <dt>Visit</dt>
                  <dd>
                    124 Chalan Achote Drive
                    <br />
                    Tamuning, Guam 96913
                  </dd>
                </div>
                <div>
                  <dt>Call</dt>
                  <dd>
                    <a href="tel:+16714771826">(671) 477-1826</a>
                  </dd>
                </div>
              </dl>
              <div className="actions">
                <Link className="btn btn-primary" to="/contact">
                  Send a message
                </Link>
              </div>
            </Reveal>
          </div>

          <nav aria-label="Start here" className="doors3">
            {START_HERE_DOORS.map((door) => (
              <Link key={door.number} to={door.to} className="door3">
                <span className="num">{door.number}</span>
                <h3 className="h3">{door.title}</h3>
                <p>{door.description}</p>
                <span className="arr" aria-hidden="true">
                  ↗
                </span>
              </Link>
            ))}
          </nav>
        </div>
      </section>
    </div>
  );
}
