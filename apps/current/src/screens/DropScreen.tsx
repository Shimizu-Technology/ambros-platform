import { fullPacks as CURRENT_PACKS } from "../../../../api/config/current_packs.json";
import { itemPhotoClass, RewardPrice } from "@ambros/current-cards";
import { shopItems } from "../lib/shop";
import { isRaffle } from "../lib/ladder";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { RewardsLadder } from "../components/RewardsLadder";
import { EventRow } from "../components/EventRow";
import { featuredSize } from "../lib/photo";
import { formatPoints } from "../lib/points";
import { Burst } from "../components/Burst";
import { IconBell, IconCheck, IconChevron, IconScan } from "../components/Icons";
import { ItemPhoto, Photo } from "../components/Media";
import { Footer, useOpenJoin } from "../components/Shell";
import { useSheet } from "../components/Sheet";
import { ScreenState } from "../components/ScreenState";
import { ItemFlow } from "../flows/ItemFlow";
import { JoinFlow } from "../flows/JoinFlow";
import { PromoNotRunningSheet, PromoSheet } from "../flows/PromoSheet";
import { promotionLookupFrom, type PromotionLookup } from "../data/promotions";
import type { Promotion } from "../data/types";
import { rewardsMode, rewardsUrl } from "../lib/rewardsMode";
import { mediaUrl } from "../lib/config";
import { countdownTo, promoRows, type DropPhase } from "../lib/dropState";
import { comingUp, filterEvents } from "../lib/events";
import { useReducedMotion } from "../lib/motion";
import { dropWhenLong, dropWhenShort, monthDay } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";
import { Packs } from "../components/Packs";

const STACKED_INTRO = "(max-width: 767px)";
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The countdown's digits. A digit that changed since the last tick is a new element (keyed by its
 * value) that drops into place; the rest stay still, and nothing moves on the first render.
 */
function TickNumber({ value }: { value: string }) {
  const prev = useRef<string | null>(null);
  const last = prev.current;
  useEffect(() => {
    prev.current = value;
  }, [value]);
  return (
    <b className="num">
      {[...value].map((d, i) => (
        <span key={`${i}-${d}`} className={last !== null && last[i] !== d ? "dg tick" : "dg"}>
          {d}
        </span>
      ))}
    </b>
  );
}

function CountdownBlock({ target, now }: { target: number; now: number }) {
  const c = countdownTo(target, now);
  const units = [
    [c.days, "days"],
    [c.hours, "hrs"],
    [c.minutes, "min"],
    [c.seconds, "sec"],
  ] as const;
  return (
    <div
      className="cd-n"
      role="timer"
      aria-label="Time until the drop"
      data-testid="drop-countdown"
    >
      {units.map(([v, label]) => (
        <span key={label}>
          <TickNumber value={pad(v)} />
          <i>{label}</i>
        </span>
      ))}
    </div>
  );
}

/**
 * Counts how many times the featured drop has gone from "before" to "live" while the tab was open
 * (the release time passing, or the demo switch). Each one replays the hero's reveal. A drop that
 * is already live when the tab opens shows at rest, so the first paint stays fast.
 */
function useGoLive(dropId: string | null, phase: string | null): number {
  // Adjusted during render (React's "storing information from previous renders" pattern), so the
  // hero commits once, already keyed for the reveal, and never flashes its end state first.
  const [seen, setSeen] = useState({ dropId, phase, reveals: 0 });
  if (seen.dropId !== dropId || seen.phase !== phase) {
    const wentLive =
      dropId !== null && seen.dropId === dropId && seen.phase === "before" && phase === "live";
    const reveals = seen.reveals + (wentLive ? 1 : 0);
    setSeen({ dropId, phase, reveals });
    return reveals;
  }
  return seen.reveals;
}

function DemoPhaseSwitch({ phase }: { phase: DropPhase }) {
  const { dropOverride, setDropOverride } = useAppState();
  const options: DropPhase[] = ["before", "live", "over"];
  return (
    <div
      className="demo-seg"
      role="group"
      aria-label="Demo: drop state"
      data-testid="demo-drop-state"
    >
      <span>Demo</span>
      {options.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={(dropOverride ?? phase) === p}
          onClick={() => setDropOverride(p)}
        >
          {p === "before" ? "Before" : p === "live" ? "Live" : "Over"}
        </button>
      ))}
    </div>
  );
}

export function DropScreen() {
  const app = useAppState();
  const { hero, now, dropGoal, rungs, goal, release: nextDrop } = useDrop();
  const sheet = useSheet();
  const openJoin = useOpenJoin();
  const mode = rewardsMode();
  const { data } = app;
  const reduceMotion = useReducedMotion();
  const [stacked, setStacked] = useState(() => window.matchMedia?.(STACKED_INTRO).matches);
  useEffect(() => {
    const layout = window.matchMedia?.(STACKED_INTRO);
    if (!layout) return;
    const update = () => setStacked(layout.matches);
    layout.addEventListener?.("change", update);
    return () => layout.removeEventListener?.("change", update);
  }, []);
  const reveals = useGoLive(
    hero.kind === "drop" ? hero.drop.id : null,
    hero.kind === "drop" ? hero.phase : null,
  );
  const openPromo = (promo: Promotion) => sheet.open(<PromoSheet promo={promo} />, "Promotion");

  if (data.status !== "ready") return <ScreenState status={data.status} onRetry={app.reload} />;

  const weekend = filterEvents(data.events, "weekend", now).slice(0, 5);
  const upcoming = data.eventsStatus === "ready" ? comingUp(data.events, now, weekend.length) : [];
  const promos = promoRows(
    data.promotions.promotions,
    now,
    hero.kind === "promotion" ? hero.promotion.id : null,
  );
  const gone = [...data.promotions.pastDrops]
    .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt))
    .slice(0, 3);

  const showMerch =
    hero.kind === "none" && mode === "native" && data.promotionsStatus !== "loading";
  const dropLine =
    nextDrop?.kind === "drop" ? "The next drop is on its way." : "Check here for the next drop.";
  const merch = showMerch ? rungs.filter((item) => !isRaffle(item)) : [];
  const { pointsPerPack } = data.catalog;
  // Prefer an in-stock outdoor photo that is not already on the ladder.
  const feature = showMerch
    ? shopItems(data.catalog, data.promotions.pastDrops).find(
        (item) =>
          !item.soldOut &&
          item.category === "outdoor" &&
          item.image.framed &&
          !data.catalog.ladderIds.includes(item.id) &&
          (item.image.path || item.image.url),
      )
    : undefined;
  const first = feature ?? merch.find((item) => !item.soldOut) ?? merch[0];
  let top;
  if (hero.kind === "drop") {
    const { drop, phase } = hero;
    const lead = app.itemById(drop.leadItemId);
    const drawItem = drop.drawItemId ? app.itemById(drop.drawItemId) : undefined;
    const release = Date.parse(drop.startsAt);
    const notified = app.notified.has(drop.id);
    const owned = app.orders.some((o) => o.item.id === drop.leadItemId);
    const whenLong = dropWhenLong(release);
    const notify = () => {
      if (!app.isMember) {
        sheet.open(
          <JoinFlow
            pending={{
              type: "notify",
              key: drop.id,
              lead: `Join and we’ll save your interest in the drop. It goes live ${whenLong}.`,
              done: `We saved your interest in the drop. It goes live ${whenLong}.`,
            }}
          />,
          "Join Rewards",
        );
        return;
      }
      // Demo drops live on this device only (no drop exists on the server yet).
      app.requestNotify(drop.id, !notified).catch(() => undefined);
    };
    top = (
      <div
        className={`b-top${reveals && phase === "live" ? " go-live" : ""}`}
        key={phase === "live" ? `live-${reveals}` : "before"}
        data-testid="drop-hero"
        data-phase={phase}
      >
        <section className="hero" aria-labelledby="h-drop">
          <div className="hero-ph">
            <Photo media={drop.heroPhoto} priority />
          </div>
          <div className="hero-tx">
            <p className="k hero-k">
              Drop {drop.number} · {drop.collab}
            </p>
            <h1 className="dh hero-h" id="h-drop">
              {drop.headline.map((line, i) => (
                <span key={i} className="hero-line">
                  {line}
                </span>
              ))}
            </h1>
            <p className="line hero-l">{drop.tagline}</p>
          </div>
        </section>
        <section className="cd" aria-label="Drop status">
          {phase === "live" ? (
            <>
              <p className="k cd-k">Live now · {drop.perMemberLimit} per member</p>
              <p className="cd-live num" data-testid="drop-left">
                {drop.stockLeft} of {drop.stockTotal} left
                {reveals && !reduceMotion ? <Burst delay={420} className="burst-left" /> : null}
              </p>
            </>
          ) : (
            <>
              <p className="k cd-k">Drops {dropWhenShort(release)}</p>
              <CountdownBlock target={release} now={now} />
            </>
          )}
          <div className="cd-btn">
            {phase === "live" ? (
              owned ? (
                <button type="button" className="btn btn-primary btn-block" disabled>
                  You’ve got yours · 1 per member
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  onClick={() => sheet.open(<ItemFlow itemId={drop.leadItemId} />, "Reward")}
                >
                  Redeem · {formatPoints(lead?.points ?? 0)} pts
                </button>
              )
            ) : app.restoringMember ? (
              // A returning member's session is coming back: hold the button's place, no Join.
              <span
                className="btn btn-primary btn-block member-wait"
                aria-hidden="true"
                data-testid="notify-me-restoring"
              >
                <IconBell /> Notify me
              </span>
            ) : app.isMember && notified ? (
              <button
                type="button"
                className="btn btn-ghost btn-block"
                aria-pressed="true"
                onClick={notify}
              >
                <IconCheck /> Interest saved
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={notify}
                data-testid="notify-me"
              >
                <IconBell /> Notify me
              </button>
            )}
          </div>
          <p className="cd-fine">
            {lead ? (
              <>
                {lead.shortName.replace(/^./, (c) => c.toUpperCase())}{" "}
                <RewardPrice pointsPerPack={pointsPerPack} points={formatPoints(lead.points)} />{" "}
                ·{" "}
              </>
            ) : null}
            {drop.perMemberLimit} per member · {drop.stockTotal} on island.
            {/* A draw item missing from the catalog says nothing rather than "The draw item…". */}
            {drawItem ? ` The ${drawItem.shortName} is a draw.` : ""}
          </p>
          {__DEMO_CONTENT__ ? <DemoPhaseSwitch phase={phase} /> : null}
        </section>
      </div>
    );
  } else if (hero.kind === "promotion") {
    const p = hero.promotion;
    top = (
      <div className={p.photo ? "b-top" : "b-text"} data-testid="drop-hero" data-phase="over">
        <section className="hero" aria-labelledby="h-drop">
          {p.photo ? (
            <div className="hero-ph">
              <Photo media={p.photo} priority />
            </div>
          ) : null}
          <div className="hero-tx">
            <p className="k hero-k">{p.kicker}</p>
            <h1 className="dh hero-h" id="h-drop">
              {p.title}
            </h1>
            <p className="line hero-l">{p.line}</p>
            <button
              type="button"
              className="btn btn-ghost-w btn-sm hero-more"
              onClick={() => openPromo(p)}
              data-testid="hero-promo-details"
            >
              Details &amp; rules
            </button>
          </div>
        </section>
        <section className="cd" aria-label="Drop status">
          <p className="k cd-k">
            {hero.endedDrop ? `Drop ${hero.endedDrop.number} is gone` : "Next drop"}
          </p>
          <p className="cd-over" data-testid="drop-over">
            {dropLine}
          </p>
          <div className="cd-btn">
            {mode === "off" ? null : mode === "external" ? (
              <a className="btn btn-primary btn-block" href={rewardsUrl()}>
                Join Rewards
              </a>
            ) : app.restoringMember ? (
              // A returning member's session is coming back: the member's button, held hidden.
              <span
                className="btn btn-primary btn-block member-wait"
                aria-hidden="true"
                data-testid="hero-cta-restoring"
              >
                <IconScan /> Scan to stack points
              </span>
            ) : app.isMember ? (
              <Link className="btn btn-primary btn-block" to="/scan">
                <IconScan /> Scan to stack points
              </Link>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => openJoin()}
              >
                Join Rewards
              </button>
            )}
          </div>
          {__DEMO_CONTENT__ ? <DemoPhaseSwitch phase="over" /> : null}
        </section>
      </div>
    );
  } else if (data.promotionsStatus === "loading") {
    top = (
      <div className="b-text b-loading" data-testid="drop-hero-loading" aria-busy="true">
        <div className="hero-tx">
          <p className="k hero-k">Loading</p>
          <div className="sk sk-h" />
          <div className="sk" />
        </div>
      </div>
    );
  } else if (showMerch) {
    const canJoin = !app.isMember && !app.restoringMember;
    top = (
      <div className="merch-home" data-testid="drop-hero" data-phase="over">
        <section className="merch-intro" aria-labelledby="h-drop">
          <div>
            <p className="k">Guam residents · 21+</p>
            <h1 className="dh" id="h-drop">
              Scan your 12-pack. <span>Get the gear.</span>
            </h1>
            <p
              className="line"
              data-testid={!app.isMember && !app.restoringMember ? "points-strip" : undefined}
            >
              <Packs>{`${CURRENT_PACKS}. Scratch the card in each 12-pack to earn points.`}</Packs>
              {pointsPerPack ? (
                <>
                  {" "}
                  <b className="price-points">{pointsPerPack} pts</b> per pack.
                </>
              ) : null}
            </p>
            <div className="merch-actions">
              <Link className="btn btn-primary" to="/rewards">
                Browse Rewards <IconChevron />
              </Link>
              {canJoin ? (
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => openJoin()}
                  aria-describedby="join-needs"
                >
                  Free to join
                </button>
              ) : null}
            </div>
            {canJoin ? (
              <p id="join-needs">Use your birth date and a mobile number or email.</p>
            ) : null}
            {__DEMO_CONTENT__ ? <DemoPhaseSwitch phase="over" /> : null}
          </div>
          {first ? (
            <button
              type="button"
              className="merch-feature"
              aria-haspopup="dialog"
              onClick={() => sheet.open(<ItemFlow itemId={first.id} />, first.name)}
            >
              <span className={first.image.framed ? "merch-photo fr" : "merch-photo"}>
                {first.image.url || first.image.path ? (
                  <Photo
                    className={itemPhotoClass(first)}
                    media={first.image}
                    priority
                    drawn={featuredSize}
                  />
                ) : (
                  <ItemPhoto item={first} className="merch-placeholder" />
                )}
              </span>
              <span className="merch-caption">
                <strong>{first.name}</strong>
                <span>
                  <RewardPrice pointsPerPack={pointsPerPack} points={formatPoints(first.points)} />
                </span>
                {first.soldOut ? <b>Out of stock</b> : null}
                <IconChevron />
              </span>
            </button>
          ) : __DEMO_CONTENT__ ? (
            <div className="merch-feature merch-photo">
              <Photo
                media={{
                  path: "photos/fokai-umbrella-wide.jpg",
                  alt: "Fōkai umbrella on the beach",
                  width: 800,
                  height: 533,
                }}
                priority
              />
            </div>
          ) : null}
        </section>
      </div>
    );
  } else {
    top = (
      <div className="b-text" data-testid="drop-hero" data-phase="over">
        <section className="hero" aria-labelledby="h-drop">
          <div className="hero-tx">
            <p className="k hero-k">Current Guam</p>
            <h1 className="dh hero-h" id="h-drop">
              {dropLine}
            </h1>
            {__DEMO_CONTENT__ ? <DemoPhaseSwitch phase="over" /> : null}
          </div>
        </section>
      </div>
    );
  }

  // Put events first only when the intro stacks. Side-by-side layouts lead with the ladder.
  const eventsFirst = stacked && showMerch;
  const ladder = (
    <>
      {showMerch && rungs.length ? (
        <section className="rs" aria-labelledby="home-ladder">
          <div className="sh-row">
            <h2 className="sh" id="home-ladder">
              The ladder
            </h2>
            <Link className="more" to="/rewards/shop">
              Shop all <IconChevron />
            </Link>
          </div>
          <RewardsLadder
            rungs={rungs}
            hero={hero}
            goal={goal}
            release={nextDrop}
            featured={first}
          />
        </section>
      ) : null}
      {showMerch ? (
        <p className="merch-notice">
          <b>{dropLine}</b> A drop is limited merch, released at a set time.
        </p>
      ) : null}
    </>
  );

  return (
    <div className="screen-drop">
      {top}
      {/* Keep points and events reachable on a stalled feed. The placeholder's rows
          start below the fold, so mount the settled layout at its own height. */}
      <div className="wrap b-low" key={data.promotionsStatus === "loading" ? "loading" : "ready"}>
        {!eventsFirst ? ladder : null}
        {app.restoringMember ? (
          // A returning member: the member's row, held hidden (same parts, same height) until
          // the session is back, so neither a Join button nor a layout shift shows.
          <section
            className="pr pr-wait"
            aria-busy="true"
            aria-label="Your points"
            data-testid="points-strip-restoring"
          >
            <span className="pr-l">
              <span className="k">Your points</span>
              <span className="pr-v">
                <b className="num">0</b>
                <span>{dropGoal.say}</span>
              </span>
            </span>
            <span className="btn btn-primary btn-sm">
              <IconScan /> Scan
            </span>
          </section>
        ) : mode !== "native" ? (
          mode === "external" && hero.kind === "none" ? (
            <div className="pr">
              <a className="btn btn-primary btn-sm" href={rewardsUrl()}>
                Join Rewards
              </a>
            </div>
          ) : null
        ) : showMerch && !app.isMember ? null : (
          <section className="pr" aria-label="Your points" data-testid="points-strip">
            {app.isMember ? (
              <>
                <Link className="pr-l" to="/rewards">
                  <span className="k">Your points</span>
                  <span className="pr-v">
                    <b className="num">{formatPoints(app.points)}</b>
                    <span>{dropGoal.say}</span>
                  </span>
                </Link>
                <Link className="btn btn-primary btn-sm" to="/scan">
                  <IconScan /> Scan
                </Link>
              </>
            ) : (
              <>
                <p className="pr-p">
                  <b>
                    <Packs>Scratch the card in each 12-pack to earn points.</Packs>
                  </b>
                  {pointsPerPack ? (
                    <>
                      {" "}
                      <span className="nowrap">1 × 12-pack</span> ={" "}
                      <span className="price-points">{pointsPerPack} pts.</span>
                    </>
                  ) : null}
                </p>
                {hero.kind === "drop" ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => openJoin()}
                  >
                    Join Rewards
                  </button>
                ) : null}
              </>
            )}
          </section>
        )}

        {promos.length ? (
          <section className="promos" aria-label="Promotions">
            <ul className="promo-rows">
              {promos.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="promo"
                    onClick={() => openPromo(p)}
                    data-testid="promo-row"
                  >
                    {p.photo ? (
                      <span className="promo-ph">
                        <Photo media={{ ...p.photo, alt: "" }} drawn="96px" />
                      </span>
                    ) : (
                      <span className="promo-ph promo-ph-blank" aria-hidden="true">
                        21+
                      </span>
                    )}
                    <span className="promo-m">
                      <span className="k">{p.kicker}</span>
                      <b>{p.title}</b>
                      <span>{p.line}</span>
                    </span>
                    <IconChevron />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="wk" aria-labelledby="h-wk">
          <div className="sh-row">
            <h2 className="sh" id="h-wk">
              This weekend
            </h2>
            <Link className="more" to="/events">
              All events <IconChevron />
            </Link>
          </div>
          {data.eventsStatus === "loading" ? (
            <div className="sk" aria-busy="true" data-testid="weekend-loading" />
          ) : data.eventsStatus === "error" ? (
            <p className="empty">This weekend’s list didn’t load. Check back in a bit.</p>
          ) : weekend.length ? (
            <ul className="evs">
              {weekend.map((e) => (
                <EventRow key={e.id} event={e} now={now} />
              ))}
            </ul>
          ) : (
            <p className="empty">Nothing on the list yet.</p>
          )}
        </section>

        {eventsFirst && weekend.length ? ladder : null}
        {upcoming.length ? (
          <section className="wk" aria-labelledby="h-upcoming">
            <h2 className="sh" id="h-upcoming">
              Coming up
            </h2>
            <ul className="evs">
              {upcoming.map((event) => (
                <EventRow key={event.id} event={event} now={now} />
              ))}
            </ul>
          </section>
        ) : null}

        {eventsFirst && !weekend.length ? ladder : null}
        {gone.length ? (
          <section className="rs gone-sec" aria-labelledby="h-gone">
            <div className="sh-row">
              <h2 className="sh" id="h-gone">
                Gone
              </h2>
              <span className="k">Past drops</span>
            </div>
            <div className="gone-row">
              {gone.map((g) => {
                const item = app.itemById(g.itemId);
                if (!item) return null;
                return (
                  <figure className="gone" key={g.number}>
                    <span className="gone-ph">
                      <img src={mediaUrl(item.image.path)} alt={item.name} loading="lazy" />
                      <b>Gone</b>
                    </span>
                    <figcaption>
                      <span className="k">
                        Drop {g.number} · {monthDay(Date.parse(g.endedAt))}
                      </span>
                      <b>{item.name}</b>
                      <span>{g.note}</span>
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          </section>
        ) : null}
        <Footer />
      </div>
    </div>
  );
}

/**
 * `/promos/:slug`, the link a promo share sends: the Drop tab with that promo's sheet open. A
 * promo that ended or hasn't started says so (slice W4); one that's gone lands on the Drop tab.
 */
export function PromoLanding() {
  const { slug } = useParams();
  const app = useAppState();
  const sheet = useSheet();
  const navigate = useNavigate();
  const opened = useRef<string | null>(null);
  const { promotionsStatus, promotionsAskingAgain } = app.data;
  const promotions = app.data.promotions.promotions;
  const lookup = app.clients.promotions.lookupPromotion;

  // Leaving the route drops any lookup still in flight, so it can't open a sheet over another tab.
  useEffect(
    () => () => {
      opened.current = null;
    },
    [],
  );

  useEffect(() => {
    // When the feed is asked again, the lookup goes ahead with what the page has (nothing yet).
    const waiting = promotionsStatus === "loading" && !promotionsAskingAgain;
    if (sheet.hasLayer) {
      opened.current = null;
      return;
    }
    if (waiting || !slug || opened.current === slug) return;
    opened.current = slug;
    const show = (found: PromotionLookup) => {
      if (opened.current !== slug) return;
      if (found.status === "running")
        sheet.open(<PromoSheet promo={found.promotion} />, "Promotion", { parent: "/" });
      else if (found.status === "ended")
        sheet.open(
          <PromoNotRunningSheet title={found.title} state="ended" at={found.endsAt} />,
          "Promotion",
          { parent: "/" },
        );
      else if (found.status === "scheduled")
        sheet.open(
          <PromoNotRunningSheet
            title={found.title}
            state="scheduled"
            at={found.startsAt}
            promoId={found.id}
          />,
          "Promotion",
          { parent: "/" },
        );
      else navigate("/", { replace: true });
    };
    const listed = promotions.find((p) => p.slug === slug);
    const fromList = listed ? promotionLookupFrom(listed) : null;
    // The feed lists running and scheduled promotions only, so anything else asks the API.
    if (fromList?.status === "running" || !lookup) {
      show(fromList ?? { status: "missing" });
      return;
    }
    lookup(slug).then(show, () => show(fromList ?? { status: "missing" }));
  }, [promotionsStatus, promotionsAskingAgain, slug, promotions, sheet, navigate, lookup]);

  return <DropScreen />;
}
