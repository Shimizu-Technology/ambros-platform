import { AMBROS_PALETTE, CURRENT_GUAM_PALETTE } from "@ambros/ui-tokens";

interface MarkProps {
  className?: string;
}

/**
 * Custom geometric Chamorro slingstone / shield emblem for Ambros Inc. (Est. 1949).
 * Original vector artwork — zero harvested image assets committed to git.
 */
export function AmbrosCrestMark({
  className = "h-11 w-12",
  tone = "light",
}: MarkProps & { tone?: "light" | "onDark" }) {
  const outerStroke = tone === "onDark" ? "#F6F5F2" : AMBROS_PALETTE.black;

  return (
    <svg
      viewBox="0 0 88 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Slingstone outer silhouette */}
      <path
        d="M44 3C57.5 10.5 72 22.5 76.5 40C72 57.5 57.5 69.5 44 77C30.5 69.5 16 57.5 11.5 40C16 22.5 30.5 10.5 44 3Z"
        fill={AMBROS_PALETTE.black}
        stroke={outerStroke}
        strokeWidth={tone === "onDark" ? "2.4" : "2.5"}
      />
      {/* Split crimson right half */}
      <path
        d="M44 5.5C56.4 12.6 69.8 23.8 74 40C69.8 56.2 56.4 67.4 44 74.5V5.5Z"
        fill={AMBROS_PALETTE.crimson}
      />
      {/* Crisp white inner ring */}
      <path
        d="M44 9C54.6 15.2 66.2 25.1 70 40C66.2 54.9 54.6 64.8 44 71C33.4 64.8 21.8 54.9 18 40C21.8 25.1 33.4 15.2 44 9Z"
        stroke={AMBROS_PALETTE.white}
        strokeWidth="1.8"
      />
      {/* Center horizontal white banner */}
      <rect
        x="4"
        y="30"
        width="80"
        height="20"
        rx="1.5"
        fill={AMBROS_PALETTE.white}
        stroke={AMBROS_PALETTE.black}
        strokeWidth="2"
      />
      <text
        x="44"
        y="44.2"
        textAnchor="middle"
        fill={AMBROS_PALETTE.black}
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="700"
        fontSize="13.5"
        letterSpacing="1.4"
      >
        AMBROS
      </text>
      <text
        x="44"
        y="62.5"
        textAnchor="middle"
        fill={AMBROS_PALETTE.white}
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="600"
        fontSize="8.5"
        letterSpacing="1.2"
      >
        EST. 1949
      </text>
    </svg>
  );
}

/**
 * Text-and-vector-only Current GUAM wordmark for Phase 1 open bridge & pre-footer card.
 * Strictly zero alcohol product or consumption imagery.
 */
export function CurrentGuamWordmark({
  className = "h-12 w-auto",
  tone = "dark",
}: MarkProps & { tone?: "dark" | "light" }) {
  const ink = tone === "light" ? AMBROS_PALETTE.white : CURRENT_GUAM_PALETTE.charcoal;

  return (
    <svg
      viewBox="0 0 220 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Current GUAM wordmark"
    >
      <text
        x="2"
        y="34"
        fill={ink}
        fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
        fontStyle="italic"
        fontWeight="700"
        fontSize="32"
        letterSpacing="-0.8"
      >
        Current
      </text>
      <rect x="2" y="42" width="44" height="3.5" rx="1.5" fill={CURRENT_GUAM_PALETTE.teal} />
      <text
        x="54"
        y="50"
        fill={ink}
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="700"
        fontSize="16"
        letterSpacing="5.5"
      >
        GUAM
      </text>
    </svg>
  );
}
