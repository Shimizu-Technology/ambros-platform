import { Link, type LinkProps } from "react-router-dom";
import { consentBody, type ConsentWording } from "../lib/consentWording";
import { holdTaps } from "./tapShield";

/**
 * A consent wording exactly as the server records it: the bold lead, the body, then "See Terms and
 * Privacy." with the two words as links.
 */
export function ConsentText({
  wording,
  phoneMasked,
  legalLinkProps,
  linksBelow = false,
}: {
  wording: ConsentWording;
  phoneMasked?: string | null;
  legalLinkProps?: Pick<LinkProps, "state" | "replace">;
  /** Leave out "See Terms and Privacy.": the caller shows it with ConsentLinks, on its own row. */
  linksBelow?: boolean;
}) {
  // The masked number never breaks across lines.
  const [bodyStart, bodyEnd] = wording.body.includes("{phone}")
    ? wording.body.split("{phone}")
    : [consentBody(wording), undefined];
  return (
    <>
      <b>{wording.lead}</b> {bodyStart}
      {bodyEnd !== undefined ? (
        <>
          <span className="nowrap">
            {consentBody({ ...wording, body: "{phone}" }, phoneMasked)}
          </span>
          {bodyEnd}
        </>
      ) : null}
      {linksBelow ? null : (
        <>
          {" "}
          <TailLinks wording={wording} legalLinkProps={legalLinkProps} />
        </>
      )}
    </>
  );
}

/**
 * "See Terms and Privacy." on a row of its own, under a consent box: each link is a full 44px
 * target that covers no other words, box or link.
 */
export function ConsentLinks({
  wording,
  legalLinkProps,
  testId,
}: {
  wording: ConsentWording;
  legalLinkProps?: Pick<LinkProps, "state" | "replace">;
  testId?: string;
}) {
  return (
    <p className="legal-row" data-testid={testId} ref={holdTaps}>
      <TailLinks wording={wording} legalLinkProps={legalLinkProps} />
    </p>
  );
}

function TailLinks({
  wording,
  legalLinkProps,
}: {
  wording: ConsentWording;
  legalLinkProps?: Pick<LinkProps, "state" | "replace">;
}) {
  const [before, afterTerms] = wording.tail.split("Terms");
  const [middle, after] = (afterTerms ?? "").split("Privacy");
  return (
    <>
      {before}
      <Link className="linkbtn" to="/terms" {...legalLinkProps}>
        Terms
      </Link>
      {middle}
      <Link className="linkbtn" to="/privacy" {...legalLinkProps}>
        Privacy
      </Link>
      {after}
    </>
  );
}
