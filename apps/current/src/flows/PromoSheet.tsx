import { Fragment, useEffect, useState, type ReactNode } from "react";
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
import { dropWhenLong } from "../lib/time";

const ELIGIBILITY = "Rewards are for Guam residents 21 and older.";

/** **bold** and _italic_ inside one paragraph, as React nodes (never raw HTML). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/**
 * Simple Markdown: blank lines split paragraphs, other line breaks become spaces. Linear: one
 * split on "\n", each line trimmed once (no backtracking regex over long whitespace).
 */
export function rulesParagraphs(text: string): string[] {
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line) {
      current.push(line);
    } else if (current.length) {
      paragraphs.push(current.join(" "));
      current = [];
    }
  }
  if (current.length) paragraphs.push(current.join(" "));
  return paragraphs;
}

export function RulesText({ text, testId }: { text: string; testId?: string }) {
  const paragraphs = rulesParagraphs(text);
  return (
    <div className="rules" data-testid={testId}>
      {paragraphs.map((p, i) => (
        <p key={i}>{inline(p)}</p>
      ))}
    </div>
  );
}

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
            <RulesText text={promo.rules} testId="promo-rules" />
          </section>
        ) : null}
        {promo.freeEntry ? (
          <section className="p-sec" aria-labelledby="h-promo-free">
            <h3 className="k" id="h-promo-free">
              Free entry by mail
            </h3>
            <RulesText text={promo.freeEntry} testId="promo-free-entry" />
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
