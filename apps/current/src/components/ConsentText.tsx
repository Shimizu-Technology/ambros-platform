import { Link } from "react-router-dom";
import { consentBody, type ConsentWording } from "../lib/consentWording";

/**
 * A consent wording exactly as the server records it: the bold lead, the body, then "See Terms and
 * Privacy." with the two words as links. `onLeave` runs before a link navigates (closing a sheet).
 */
export function ConsentText({
  wording,
  phoneMasked,
  onLeave,
}: {
  wording: ConsentWording;
  phoneMasked?: string | null;
  onLeave?: () => void;
}) {
  // "See Terms and Privacy." → links on "Terms" and "Privacy", the rest as written.
  const [before, afterTerms] = wording.tail.split("Terms");
  const [middle, after] = (afterTerms ?? "").split("Privacy");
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
      ) : null}{" "}
      {before}
      <Link className="linkbtn" to="/terms" onClick={onLeave}>
        Terms
      </Link>
      {middle}
      <Link className="linkbtn" to="/privacy" onClick={onLeave}>
        Privacy
      </Link>
      {after}
    </>
  );
}
