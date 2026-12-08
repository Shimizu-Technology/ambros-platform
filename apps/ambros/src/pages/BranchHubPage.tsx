import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Clock,
  Globe,
  Mail,
  MapPin,
  Megaphone,
  Phone,
} from "lucide-react";
import {
  DEFAULT_OCEANIA_BRANCHES,
  fetchPublicBranch,
  formatBranchLocalClock,
  type HoursRow,
  type PublicBranch,
} from "../lib/oceania";

interface BranchHubPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBranch?: PublicBranch | null;
}

function ScheduleCard({ title, rows }: { title: string; rows: HoursRow[] }) {
  return (
    <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-5 space-y-3">
      <h3 className="ambros-display m-0 text-[15px] font-bold uppercase tracking-[0.12em] text-[#121212]">
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="m-0 text-[14.5px] text-[#5f5c57]">
          Call this island desk for current operating hours.
        </p>
      ) : (
        <dl className="m-0 divide-y divide-[#e4e2dd] text-[14.5px]">
          {rows.map((row, index) => (
            <div
              key={`${row.days}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
            >
              <dt className="font-semibold text-[#121212]">{row.days}</dt>
              <dd className="m-0 tabular-nums text-[#45433f]">{row.hours}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function BranchHubPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBranch,
}: BranchHubPageProps) {
  const { slug = "" } = useParams<{ slug: string }>();
  const normalizedSlug = slug.trim().toLowerCase();

  const resolvedFallback =
    initialBranch !== undefined
      ? initialBranch
      : (DEFAULT_OCEANIA_BRANCHES.find((b) => b.slug === normalizedSlug) ?? null);

  const [branch, setBranch] = useState<PublicBranch | null>(resolvedFallback);
  const [loading, setLoading] = useState<boolean>(() => !skipRemoteFetch && Boolean(apiBaseUrl));
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (skipRemoteFetch) {
      const nextFallback =
        initialBranch !== undefined
          ? initialBranch
          : (DEFAULT_OCEANIA_BRANCHES.find((b) => b.slug === normalizedSlug) ?? null);
      setBranch(nextFallback);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoading(true);

    void fetchPublicBranch(normalizedSlug, apiBaseUrl, controller.signal).then((loaded) => {
      if (active) {
        setBranch(loaded);
        setLoading(false);
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [normalizedSlug, apiBaseUrl, skipRemoteFetch, initialBranch]);

  if (loading && !branch) {
    return (
      <div className="bg-white py-12 sm:py-16">
        <div className="ambros-wrap max-w-4xl space-y-4">
          <p className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
            Loading Island Hub…
          </p>
          <div className="h-10 w-2/3 animate-pulse rounded-[2px] bg-[#f6f5f2]" />
          <div className="h-32 w-full animate-pulse rounded-[2px] bg-[#f6f5f2]" />
        </div>
      </div>
    );
  }

  if (!branch) {
    return (
      <div className="bg-white py-12 sm:py-16" data-testid="branch-not-found-state">
        <div className="ambros-wrap max-w-3xl space-y-6">
          <div className="space-y-3 border-b border-[#e4e2dd] pb-6">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              Oceania Network
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,3.6rem)] font-bold uppercase leading-[0.95] text-[#121212]">
              Island Hub Not Found<span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h1>
            <p className="m-0 text-[16.5px] leading-[1.6] text-[#5f5c57]">
              We could not find an Oceania branch matching that link. Choose one of our four active
              island hubs below.
            </p>
          </div>
          <Link to="/oceania" className="ambros-btn ambros-btn--red">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>View All Oceania Hubs</span>
          </Link>
        </div>
      </div>
    );
  }

  const clock = formatBranchLocalClock(branch.timezone, now);
  const warehouseRows = branch.hours_json?.warehouse ?? [];
  const officeRows = branch.hours_json?.office ?? [];

  return (
    <div className="bg-white" data-testid={`branch-hub-${branch.slug}`}>
      {/* Header Band */}
      <section className="bg-[#121212] py-10 text-white sm:py-14">
        <div className="ambros-wrap space-y-6">
          <Link
            to="/oceania"
            className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#d5d2cc] no-underline hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Oceania Hubs</span>
          </Link>

          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className="ambros-display rounded-[2px] px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.16em] text-white"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                >
                  {branch.territory_code}
                </span>
                <span className="ambros-display text-[13px] font-semibold uppercase tracking-[0.16em] text-[#b5b1a8]">
                  {branch.timezone}
                </span>
              </div>
              <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,3.9rem)] font-bold uppercase leading-[0.95] text-white">
                {branch.name}
                <span style={{ color: "var(--ambros-crimson)" }}>.</span>
              </h1>
              {branch.description && (
                <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.6] text-[#d5d2cc]">
                  {branch.description}
                </p>
              )}
            </div>

            {/* Live Island Clock Card */}
            <div
              data-testid="branch-live-clock"
              className="shrink-0 rounded-[2px] border border-white/20 bg-white/5 px-5 py-4 text-left"
            >
              <p className="ambros-display m-0 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#b5b1a8]">
                <Clock
                  className="h-3.5 w-3.5"
                  style={{ color: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
                <span>Live Island Time</span>
              </p>
              <p className="m-0 mt-1 text-[26px] font-bold tabular-nums leading-tight text-white">
                {clock.timeText}
              </p>
              <p className="m-0 mt-0.5 text-[13.5px] text-[#d5d2cc]">
                {clock.dateText} · {clock.utcOffsetText} · {branch.timezone}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Main Hub Details */}
      <section className="py-10 sm:py-14">
        <div className="ambros-wrap space-y-10">
          {/* Active Island Announcements */}
          <div className="space-y-3" data-testid="branch-announcements-section">
            <h2 className="ambros-display m-0 text-[18px] font-bold uppercase tracking-[0.12em] text-[#121212]">
              Island Service Alerts
            </h2>
            {branch.announcements.length === 0 ? (
              <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] px-5 py-4 text-[14.5px] text-[#45433f]">
                All warehouse and delivery operations are running on their regular schedule. No
                special island alerts are active right now.
              </div>
            ) : (
              <div className="space-y-3">
                {branch.announcements.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[2px] border-l-4 border-[#e22526] bg-[#f6f5f2] p-5 space-y-1.5"
                  >
                    <p className="m-0 flex items-center gap-2 text-[16px] font-bold text-[#121212]">
                      <Megaphone
                        className="h-4 w-4 shrink-0"
                        style={{ color: "var(--ambros-crimson)" }}
                        aria-hidden="true"
                      />
                      <span>{item.title}</span>
                    </p>
                    <p className="m-0 text-[15px] leading-[1.55] text-[#2a2927]">{item.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hours + Location Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <ScheduleCard title="Warehouse Hours" rows={warehouseRows} />
            <ScheduleCard title="Office & Sales Hours" rows={officeRows} />

            {/* Location & Contact */}
            <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-5 space-y-4">
              <h3 className="ambros-display m-0 text-[15px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                Location &amp; Local Desk
              </h3>
              <dl className="m-0 space-y-3 text-[14.5px] text-[#2a2927]">
                {branch.address && (
                  <div className="flex items-start gap-2.5">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#5f5c57]" aria-hidden="true" />
                    <dd className="m-0">{branch.address}</dd>
                  </div>
                )}
                {branch.phone && (
                  <div className="flex items-center gap-2.5">
                    <Phone className="h-4 w-4 shrink-0 text-[#5f5c57]" aria-hidden="true" />
                    <dd className="m-0 tabular-nums">{branch.phone}</dd>
                  </div>
                )}
                {branch.contact_email && (
                  <div className="flex items-center gap-2.5">
                    <Mail className="h-4 w-4 shrink-0 text-[#5f5c57]" aria-hidden="true" />
                    <dd className="m-0 break-all">{branch.contact_email}</dd>
                  </div>
                )}
              </dl>

              <div className="flex flex-wrap gap-2.5 pt-2">
                {branch.map_url && (
                  <a
                    href={branch.map_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ambros-btn ambros-btn--line h-[40px] px-3.5 text-[13.5px]"
                  >
                    <span>Open Map</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
                <Link
                  to="/contact?door=new_account"
                  className="ambros-btn ambros-btn--red h-[40px] px-3.5 text-[13.5px]"
                >
                  <span>Wholesale Inquiry</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Respectful External Consumer Site Card (e.g. MarPac Saipan -> currentcnmi.com) */}
          {branch.external_consumer_url && (
            <div
              data-testid="branch-external-consumer-card"
              className="flex flex-col items-start justify-between gap-4 rounded-[2px] border border-[#121212]/20 bg-[#f6f5f2] p-6 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <p className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
                  Consumer Events &amp; Local Guide
                </p>
                <h2 className="ambros-display m-0 text-[22px] font-bold uppercase text-[#121212]">
                  {branch.external_consumer_label || "Visit Local Consumer Site"}
                </h2>
                <p className="m-0 text-[14.5px] text-[#45433f]">
                  Explore local CNMI consumer promotions and community updates hosted on our partner
                  consumer website.
                </p>
              </div>
              <a
                href={branch.external_consumer_url}
                target="_blank"
                rel="noopener noreferrer"
                className="ambros-btn ambros-btn--red shrink-0 h-[44px] px-5 text-[14px]"
              >
                <span>{branch.external_consumer_label || "Visit Current CNMI"}</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          )}

          {/* FSM / RMI Service Markets served by this hub */}
          {branch.service_markets.length > 0 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <p
                  className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  <Globe className="h-4 w-4" aria-hidden="true" />
                  <span>Export Markets Served From This Hub</span>
                </p>
                <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-[#121212]">
                  Micronesia &amp; Marshall Islands Reach
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {branch.service_markets.map((market) => (
                  <div
                    key={market.slug}
                    className="rounded-[2px] border border-[#e4e2dd] bg-white p-4 space-y-1.5"
                  >
                    <p className="ambros-display m-0 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                      {market.region_group === "fsm"
                        ? "Federated States of Micronesia"
                        : "Marshall Islands"}
                    </p>
                    <p className="m-0 text-[16px] font-bold text-[#121212]">{market.name}</p>
                    {market.description && (
                      <p className="m-0 text-[13.5px] leading-[1.5] text-[#45433f]">
                        {market.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
