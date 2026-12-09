import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Clock, Globe, MapPin, Megaphone, Phone } from "lucide-react";
import {
  BRANCH_HOURS_UNAVAILABLE_MESSAGE,
  fetchPublicBranches,
  formatBranchLocalClock,
  isSafeAnnouncementHttpsUrl,
  normalizeHoursRows,
  type PublicBranch,
} from "../lib/oceania";

interface OceaniaDirectoryPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBranches?: PublicBranch[];
}

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; branches: PublicBranch[] }
  | { status: "error"; message: string };

export function OceaniaDirectoryPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBranches,
}: OceaniaDirectoryPageProps) {
  const [state, setState] = useState<DirectoryState>(() => {
    if (initialBranches !== undefined) {
      return { status: "ready", branches: initialBranches };
    }
    if (skipRemoteFetch) {
      return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
    }
    return { status: "loading" };
  });
  const [retryCount, setRetryCount] = useState(0);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (skipRemoteFetch) {
      if (initialBranches !== undefined) {
        setState({ status: "ready", branches: initialBranches });
      } else {
        setState({ status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE });
      }
      return;
    }

    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void fetchPublicBranches(apiBaseUrl, controller.signal).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setState({ status: "ready", branches: result.branches });
      } else {
        setState({ status: "error", message: result.message });
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialBranches, retryCount]);

  const branches = useMemo(() => (state.status === "ready" ? state.branches : []), [state]);

  const serviceMarketsByGroup = useMemo(() => {
    const allMarkets = branches.flatMap((branch) =>
      (Array.isArray(branch.service_markets) ? branch.service_markets : []).map((market) => ({
        ...market,
        servingBranchSlug: branch.slug,
        servingBranchName: branch.name,
      })),
    );
    return {
      fsm: allMarkets.filter((m) => m.region_group === "fsm"),
      marshall_islands: allMarkets.filter((m) => m.region_group === "marshall_islands"),
    };
  }, [branches]);

  return (
    <div>
      {/* Direction B High-Contrast Header Band */}
      <section className="py-12 text-ink border-b border-line sm:py-16">
        <div className="ambros-wrap">
          <div className="max-w-3xl space-y-4">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              Oceania Network · Guam · Saipan · Palau · American Samoa
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.4rem,5.5vw,4.4rem)] font-bold uppercase leading-[0.94] text-ink">
              Four Island Hubs.
            </h1>
            <p className="m-0 max-w-[60ch] text-[17px] leading-[1.6] text-ink-2">
              Local warehouses, island delivery fleets, and export consolidation across Guam, the
              Northern Mariana Islands, Palau, American Samoa, the Federated States of Micronesia,
              and the Marshall Islands.
            </p>
          </div>
        </div>
      </section>

      {/* Island Hub Directory Content */}
      <section className="py-12 sm:py-16">
        <div className="ambros-wrap space-y-12">
          {state.status === "loading" && (
            <div
              data-testid="oceania-loading-state"
              className="grid grid-cols-1 gap-6 md:grid-cols-2"
              aria-label="Loading Oceania branch hubs"
            >
              {[1, 2, 3, 4].map((slot) => (
                <div key={slot} className="rounded-[10px] border border-line bg-mat p-6 space-y-4">
                  <div className="h-6 w-24 animate-pulse rounded-[2px] bg-paper-2" />
                  <div className="h-8 w-2/3 animate-pulse rounded-[2px] bg-paper-2" />
                  <div className="h-16 w-full animate-pulse rounded-[2px] bg-paper-2" />
                  <div className="h-10 w-40 animate-pulse rounded-[2px] bg-paper-2" />
                </div>
              ))}
            </div>
          )}

          {state.status === "error" && (
            <div
              data-testid="oceania-error-state"
              className="rounded-[10px] border border-line bg-paper-2 p-6 sm:p-8 space-y-4 max-w-2xl"
            >
              <h2 className="ambros-display m-0 text-[22px] font-bold uppercase text-ink">
                {state.message}
              </h2>
              <p className="m-0 text-[15px] leading-[1.6] text-ink-2">
                We could not load live island branch profiles and schedules. Try again in a moment.
              </p>
              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="ambros-btn ambros-btn--red h-[42px] px-5 text-[14px]"
              >
                Retry
              </button>
            </div>
          )}

          {state.status === "ready" && (
            <>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                {branches.map((branch) => {
                  const clock = formatBranchLocalClock(branch.timezone, now);
                  const firstWarehouseRow = normalizeHoursRows(branch.hours_json?.warehouse)[0];
                  const safeExternalUrl =
                    branch.external_consumer_url &&
                    isSafeAnnouncementHttpsUrl(branch.external_consumer_url)
                      ? branch.external_consumer_url
                      : null;

                  return (
                    <article
                      key={branch.slug}
                      data-testid={`branch-card-${branch.slug}`}
                      className="flex flex-col justify-between rounded-[10px] border border-line bg-mat p-6 transition-colors hover:border-ink/40"
                    >
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
                          <span className="ambros-display inline-flex items-center gap-2 rounded-full bg-ink px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-white">
                            {branch.territory_code}
                          </span>
                          <div
                            className="inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-2.5 py-1 text-[13px] font-medium tabular-nums text-ink"
                            aria-label={`Local time in ${branch.name}`}
                          >
                            <Clock
                              className="h-3.5 w-3.5 shrink-0"
                              style={{ color: "var(--red-ink)" }}
                              aria-hidden="true"
                            />
                            <span>{clock.timeText}</span>
                            <span className="text-ink-2">({clock.utcOffsetText})</span>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <h2 className="ambros-display m-0 text-[26px] font-bold uppercase leading-[1.06] text-ink">
                            {branch.name}
                          </h2>
                          {branch.description && (
                            <p className="m-0 text-[15px] leading-[1.6] text-ink-2">
                              {branch.description}
                            </p>
                          )}
                        </div>

                        <dl className="m-0 space-y-2 pt-1 text-[14.5px] text-[#2a2927]">
                          {branch.address && (
                            <div className="flex items-start gap-2">
                              <MapPin
                                className="mt-0.5 h-4 w-4 shrink-0 text-ink-2"
                                aria-hidden="true"
                              />
                              <dd className="m-0">{branch.address}</dd>
                            </div>
                          )}
                          {branch.phone && (
                            <div className="flex items-center gap-2">
                              <Phone className="h-4 w-4 shrink-0 text-ink-2" aria-hidden="true" />
                              <dd className="m-0 tabular-nums">{branch.phone}</dd>
                            </div>
                          )}
                          {firstWarehouseRow && (
                            <div className="flex items-start gap-2">
                              <Clock
                                className="mt-0.5 h-4 w-4 shrink-0 text-ink-2"
                                aria-hidden="true"
                              />
                              <dd className="m-0">
                                <span className="font-semibold text-ink">Warehouse:</span>{" "}
                                {firstWarehouseRow.days} · {firstWarehouseRow.hours}
                              </dd>
                            </div>
                          )}
                        </dl>

                        {Array.isArray(branch.announcements) && branch.announcements.length > 0 && (
                          <div className="rounded-[10px] border border-line bg-paper-2 px-3.5 py-2.5 text-[13.5px] text-ink">
                            <p className="m-0 flex items-center gap-1.5 font-semibold">
                              <Megaphone
                                className="h-3.5 w-3.5 shrink-0"
                                style={{ color: "var(--red-ink)" }}
                                aria-hidden="true"
                              />
                              <span>{branch.announcements[0]!.title}</span>
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-5">
                        <Link
                          to={`/oceania/${branch.slug}`}
                          className="ambros-btn ambros-btn--red h-[42px] px-4 text-[14px]"
                        >
                          <span>Open Island Hub</span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </Link>

                        {safeExternalUrl && (
                          <a
                            href={safeExternalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ambros-btn ambros-btn--line h-[42px] px-4 text-[14px]"
                          >
                            <span>{branch.external_consumer_label || "External Site"}</span>
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* FSM & Marshall Islands Export Service Markets */}
              {(serviceMarketsByGroup.fsm.length > 0 ||
                serviceMarketsByGroup.marshall_islands.length > 0) && (
                <div className="rounded-[10px] border border-line bg-paper-2 p-6 sm:p-8 space-y-6">
                  <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
                    <div className="space-y-1.5">
                      <p
                        className="ambros-display m-0 inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.16em]"
                        style={{ color: "var(--red-ink)" }}
                      >
                        <Globe className="h-4 w-4" aria-hidden="true" />
                        <span>Regional Export Markets</span>
                      </p>
                      <h2 className="ambros-display m-0 text-[28px] font-bold uppercase leading-[1.02] text-ink">
                        FSM &amp; Marshall Islands Distribution.
                      </h2>
                    </div>
                    <Link
                      to="/oceania/guam-hq"
                      className="ambros-btn ambros-btn--line h-[40px] px-4 text-[13.5px]"
                    >
                      <span>Guam HQ Export Desk</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="space-y-3">
                      <h3 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.12em] text-ink">
                        Federated States of Micronesia (FSM)
                      </h3>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {serviceMarketsByGroup.fsm.map((market) => (
                          <div
                            key={market.slug}
                            className="rounded-[10px] border border-line bg-mat p-4 space-y-1.5"
                          >
                            <p className="m-0 text-[16px] font-bold text-ink">{market.name}</p>
                            {market.description && (
                              <p className="m-0 text-[13.5px] leading-[1.5] text-ink-2">
                                {market.description}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h3 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.12em] text-ink">
                        Republic of the Marshall Islands (RMI)
                      </h3>
                      <div className="grid grid-cols-1 gap-3">
                        {serviceMarketsByGroup.marshall_islands.map((market) => (
                          <div
                            key={market.slug}
                            className="rounded-[10px] border border-line bg-mat p-4 space-y-1.5"
                          >
                            <p className="m-0 text-[16px] font-bold text-ink">{market.name}</p>
                            {market.description && (
                              <p className="m-0 text-[13.5px] leading-[1.5] text-ink-2">
                                {market.description}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
