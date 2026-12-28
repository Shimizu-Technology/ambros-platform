import { useEffect, useState, type CSSProperties } from "react";
import {
  fetchPublicLeadershipProfiles,
  safeLeadershipPhotoUrl,
  type PublicLeadershipProfile,
} from "../lib/leadership";
import { Reveal } from "./Reveal";

/** Initials for a profile with no portrait: first and last word of the name. */
function monogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

/**
 * "Leadership today": a short ruled row after the founder story (spec §2 item 4a). Name,
 * title, an optional generation label and an optional open-safe portrait. A profile without a
 * portrait gets a monogram in the same slot, so every name lines up. Nothing renders until the
 * API returns at least one active profile.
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
              <li key={profile.slug} className="lead-item" data-testid={`leader-${profile.slug}`}>
                {photoUrl ? (
                  <figure className="lead-photo">
                    <img
                      src={photoUrl}
                      alt={`Portrait of ${profile.name}`}
                      loading="lazy"
                      decoding="async"
                    />
                  </figure>
                ) : (
                  <span
                    className="lead-photo lead-photo--monogram"
                    aria-hidden="true"
                    data-testid={`leader-monogram-${profile.slug}`}
                  >
                    {monogram(profile.name)}
                  </span>
                )}
                <NameTag className="lead-name">{profile.name}</NameTag>
                {profile.title ? <p className="lead-title">{profile.title}</p> : null}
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
