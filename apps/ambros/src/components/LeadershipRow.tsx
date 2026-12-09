import { useEffect, useState, type CSSProperties } from "react";
import {
  fetchPublicLeadershipProfiles,
  safeLeadershipPhotoUrl,
  type PublicLeadershipProfile,
} from "../lib/leadership";
import { Reveal } from "./Reveal";

/**
 * "Leadership today": a short ruled row after the founder story (spec §2 item 4a). Name,
 * title, an optional generation label and an optional open-safe portrait. Nothing renders
 * until the API returns at least one active profile.
 */
export function LeadershipRow({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialProfiles,
  headingLevel = "h3",
}: {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialProfiles?: PublicLeadershipProfile[];
  headingLevel?: "h2" | "h3";
}) {
  const [profiles, setProfiles] = useState<PublicLeadershipProfile[]>(initialProfiles ?? []);

  useEffect(() => {
    if (initialProfiles) {
      setProfiles(initialProfiles);
      return;
    }
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    void fetchPublicLeadershipProfiles(apiBaseUrl, controller.signal).then((result) => {
      if (result.status === "ok") setProfiles(result.profiles);
    });
    return () => controller.abort();
  }, [apiBaseUrl, skipRemoteFetch, initialProfiles]);

  if (profiles.length === 0) return null;

  const Heading = headingLevel;
  const NameTag = headingLevel === "h2" ? "h3" : "h4";
  const style = { "--lead-cols": String(Math.min(profiles.length, 4)) } as CSSProperties;

  return (
    <div className="lead" data-testid="leadership-row">
      <Reveal>
        <div className="sec-head">
          <p className="kicker">Leadership today</p>
          <Heading className="h3" id="leadership-heading">
            The people running Ambros now.
          </Heading>
        </div>
        <ul className="lead-row" style={style} aria-labelledby="leadership-heading">
          {profiles.map((profile) => {
            const photoUrl = safeLeadershipPhotoUrl(profile);
            return (
              <li
                key={profile.slug}
                className={`lead-item${photoUrl ? "" : " lead-item--no-photo"}`}
                data-testid={`leader-${profile.slug}`}
              >
                {photoUrl ? (
                  <figure className="lead-photo">
                    <img
                      src={photoUrl}
                      alt={`Portrait of ${profile.name}`}
                      loading="lazy"
                      decoding="async"
                    />
                  </figure>
                ) : null}
                <NameTag className="lead-name">{profile.name}</NameTag>
                <p className="lead-title">{profile.title}</p>
                {profile.generation_label ? (
                  <p className="label lead-gen m-0">{profile.generation_label}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Reveal>
    </div>
  );
}
