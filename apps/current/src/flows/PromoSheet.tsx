import { useEffect, useState } from "react";
import { RichText } from "@ambros/rich-text";
import { IconClock, IconShare, IconTicket } from "../components/Icons";
import { Photo } from "../components/Media";
import type { Promotion } from "../data/types";
import { useSheet } from "../components/Sheet";
import {
  applyPromoOg,
  promoShareUrl,
  SHARE_ADVISORY,
  sharePromotion,
  type ShareOutcome,
} from "../lib/promoShare";
import { applyNoindex } from "../lib/noindex";
import { dropWhenLong, weekdayMonthDay } from "../lib/time";

const ELIGIBILITY = "Rewards are for Guam residents 21 and older.";

const SHARE_NOTE: Partial<Record<ShareOutcome, string>> = {
  copied: "Link copied.",
  failed: "Couldn’t share from this browser. Copy this link:",
};

export function PromoSheet({ promo }: { promo: Promotion }) {
  const [shareOutcome, setShareOutcome] = useState<ShareOutcome | null>(null);
  const { isOpen } = useSheet();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const shareNote = shareOutcome ? (SHARE_NOTE[shareOutcome] ?? null) : null;

  // While the sheet is open, the page's social tags describe this promo: its approved hero, or
  // the default "21+ · Enjoy responsibly" card. Closing the sheet keeps this content mounted, so
  // the tags go back on close as well as when another sheet replaces this one.
  useEffect(() => {
    if (typeof document === "undefined" || !isOpen) return undefined;
    return applyPromoOg(document, promo, window.location.origin);
  }, [promo, isOpen]);

  const share = async () => {
    setShareOutcome(await sharePromotion(promo, origin));
  };

  const starts = Date.parse(promo.startsAt);
  const ends = Date.parse(promo.endsAt);
  return (
    <div data-testid="promo-sheet">
      {promo.photo ? (
        <div className="p-media">
          <Photo media={promo.photo} />
        </div>
      ) : null}
      <div className="p-in">
        <p className="k">{promo.kicker}</p>
        <h2 className="p-title">{promo.title}</h2>
        <p className="p-text">{promo.line}</p>
        <ul className="facts">
          <li>
            <IconClock />
            <span>
              {dropWhenLong(starts)} to {dropWhenLong(ends)}
            </span>
          </li>
          {promo.brands?.length ? (
            <li>
              <IconTicket />
              <span data-testid="promo-brands">{promo.brands.join(" · ")}</span>
            </li>
          ) : null}
        </ul>
        <p className="note21">
          <span className="mk">21+</span>
          <span>{ELIGIBILITY} No purchase necessary.</span>
        </p>
        {promo.raffleNotice ? (
          <p className="fine" data-testid="promo-raffle-notice">
            {promo.raffleNotice}
          </p>
        ) : null}
        {promo.rules ? (
          <section className="p-sec" aria-labelledby="h-promo-rules">
            <h3 className="k" id="h-promo-rules">
              Official rules
            </h3>
            <RichText
              markdown={promo.rules}
              preset="full"
              topHeading={4}
              className="rules"
              data-testid="promo-rules"
            />
          </section>
        ) : null}
        {promo.freeEntry ? (
          <section className="p-sec" aria-labelledby="h-promo-free">
            <h3 className="k" id="h-promo-free">
              Free entry by mail
            </h3>
            <RichText
              markdown={promo.freeEntry}
              preset="body"
              className="rules"
              data-testid="promo-free-entry"
            />
          </section>
        ) : null}
      </div>
      <div className="pfoot">
        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={() => void share()}
          data-testid="promo-share"
          aria-describedby="promo-share-advisory"
        >
          <IconShare /> Share
        </button>
        <p className="hint">
          <span id="promo-share-advisory" data-testid="share-advisory">
            {SHARE_ADVISORY}.
          </span>{" "}
          <span aria-live="polite" data-testid="share-note">
            {shareNote ?? ""}
          </span>
        </p>
        {shareOutcome === "failed" ? (
          <input
            className="share-url"
            readOnly
            aria-label="Promotion link"
            value={promoShareUrl(promo, origin)}
            onFocus={(e) => e.currentTarget.select()}
            data-testid="share-url"
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * A shared link to a promotion that isn't running (slice W4): it says so and when, instead of
 * dropping the member on the Drop tab with no word.
 */
export function PromoNotRunningSheet({
  title,
  state,
  at,
}: {
  title: string;
  state: "ended" | "scheduled";
  at: string;
}) {
  const { close, isOpen } = useSheet();
  const when = weekdayMonthDay(Date.parse(at));
  // An ended promotion's link shouldn't be indexed while it says so.
  useEffect(() => {
    if (typeof document === "undefined" || !isOpen || state !== "ended") return undefined;
    return applyNoindex(document);
  }, [isOpen, state]);
  return (
    <div data-testid="promo-not-running" data-state={state}>
      <div className="p-in">
        <p className="k">Current Guam</p>
        <h2 className="p-title">{title}</h2>
        <p className="p-text">
          {state === "ended"
            ? `This promotion ended on ${when}.`
            : `This promotion starts on ${when}. Check back then.`}
        </p>
      </div>
      <div className="pfoot">
        <button type="button" className="btn btn-primary btn-block" onClick={close}>
          See what’s on now
        </button>
      </div>
    </div>
  );
}
