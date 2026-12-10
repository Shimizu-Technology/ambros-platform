import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { IconBack } from "../components/Icons";
import { Footer } from "../components/Shell";

function LegalPage({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Current Guam`;
    return () => {
      document.title = "Current Guam";
    };
  }, [title]);
  return (
    <div className="wrap legal">
      <Link className="back" to="/">
        <IconBack />
        Drop
      </Link>
      <p className="k">{kicker}</p>
      <h1 className="dh">{title}</h1>
      <p className="demo-note">
        Preview draft for review. Ambros Inc. and its counsel approve the final Terms and Privacy
        Policy before launch.
      </p>
      <div className="legal-body">{children}</div>
      <p className="legal-x">
        Current Guam Rewards uses one set of Terms and one Privacy Policy. See also{" "}
        {title === "Terms" ? <Link to="/privacy">Privacy</Link> : <Link to="/terms">Terms</Link>}.
      </p>
      <Footer />
    </div>
  );
}

export function TermsPage() {
  return (
    <LegalPage kicker="Current Guam · Rewards" title="Terms">
      <h2>Who can join</h2>
      <p>
        Current Guam Rewards is for Guam residents 21 and older. We check your date of birth once,
        when you join, and we don’t keep it. Employees of Ambros Inc., its suppliers, agencies and
        retail licensees, and people in their households, can’t join.
      </p>
      <h2>Points</h2>
      <p>
        Each code from a participating 12-pack adds points to your account once. Points last 365
        days, can’t be sold or transferred, and have no cash value.
      </p>
      <h2>Rewards and pickup</h2>
      <p>
        Merch is picked up at one of our partner stores. Bring a valid 21+ photo ID and your pickup
        code. Staff check your ID before handing anything over. A pickup is held for 7 days after
        its pickup window. If it expires, or you cancel it, the item goes back to inventory and your
        points are refunded.
      </p>
      <h2>Drops and raffles</h2>
      <p>
        Drops have a release time, a per-member limit and limited stock. Raffles and drop draws run
        under their own Official Rules, including a free method of entry, which are published before
        any live draw.
      </p>
      <h2>Responsible marketing</h2>
      <p>
        Current Guam follows the responsible marketing principles of the International Alliance for
        Responsible Drinking (IARD). Please enjoy responsibly, and never drink and drive.
      </p>
      <h2>Changes</h2>
      <p>We may update these Terms. The date of the latest version will appear on this page.</p>
    </LegalPage>
  );
}

export function PrivacyPage() {
  return (
    <LegalPage kicker="Current Guam · Rewards" title="Privacy">
      <h2>What we collect</h2>
      <p>
        Your mobile number, an optional email for receipts, the date and method of your age check,
        your points and your pickups. We never store your date of birth, birth year or age.
      </p>
      <h2>Browsing</h2>
      <p>
        Browsing events, drops and the shop needs no account and asks for nothing. We don’t set an
        age cookie. When you sign in, this browser tab keeps a sign-in token until you close it or
        sign out.
      </p>
      <h2>Texts</h2>
      <p>
        We text a one-time code to sign you in. Marketing texts are separate and only sent if you
        opt in; reply STOP to cancel at any time.
      </p>
      <h2>Under 21</h2>
      <p>
        We don’t knowingly collect personal information from anyone under 21. If a date of birth
        entered at sign-up shows you are under 21, we don’t store it or anything else you submitted.
      </p>
      <h2>Your choices</h2>
      <p>
        You can close your Rewards account at any time. Closing it removes your contact details and
        ends your points.
      </p>
      <h2>Security</h2>
      <p>
        Contact details are encrypted at rest, and pickup staff only see what they need to confirm a
        pickup.
      </p>
    </LegalPage>
  );
}

export function NotFoundPage() {
  return (
    <div className="wrap legal">
      <p className="k">Current Guam</p>
      <h1 className="dh">Not here</h1>
      <p className="line">
        That page doesn’t exist. The drop, events and your points are a tap away.
      </p>
      <p>
        <Link className="btn btn-primary" to="/">
          Go to the drop
        </Link>
      </p>
      <Footer />
    </div>
  );
}
