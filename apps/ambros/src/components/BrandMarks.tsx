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

/**
 * Clean monochrome architectural elevation plate representing the 1960s Tamuning warehouse.
 * Used as the dignified fallback when `hero_then_media` has not yet been uploaded to S3.
 */
export function ArchivalWarehousePlate() {
  return (
    <svg
      viewBox="0 0 1200 600"
      preserveAspectRatio="xMidYMid slice"
      xmlns="http://www.w3.org/2000/svg"
      className="h-full w-full block"
      role="img"
      aria-label="Archival architectural elevation of the 1960s Ambros Tamuning warehouse"
    >
      <defs>
        <linearGradient id="archival-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#262523" />
          <stop offset="100%" stopColor="#46433E" />
        </linearGradient>
        <pattern id="corrugation" width="14" height="14" patternUnits="userSpaceOnUse">
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="14"
            stroke="#1E1D1B"
            strokeOpacity="0.24"
            strokeWidth="2"
          />
        </pattern>
      </defs>

      <rect width="1200" height="600" fill="url(#archival-sky)" />
      {/* Horizon & archival drafting ticks */}
      <line
        x1="0"
        y1="430"
        x2="1200"
        y2="430"
        stroke="#7A766E"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <rect x="0" y="430" width="1200" height="170" fill="#1C1B19" />

      {/* Flagpoles */}
      <line x1="210" y1="120" x2="210" y2="430" stroke="#C5C1B8" strokeWidth="3" />
      <polygon points="212,126 276,138 212,158" fill="#D4D0C8" fillOpacity="0.72" />
      <line x1="255" y1="145" x2="255" y2="430" stroke="#B6B2A9" strokeWidth="2.5" />
      <polygon points="257,151 312,162 257,180" fill="#B6B2A9" fillOpacity="0.65" />

      {/* Main 1960s corrugated warehouse block */}
      <polygon points="300,260 640,210 980,260 980,430 300,430" fill="#D5D2CA" />
      <polygon points="300,260 640,210 980,260 980,430 300,430" fill="url(#corrugation)" />
      <polygon points="285,262 640,206 995,262 995,274 640,220 285,274" fill="#1A1918" />

      {/* Fascia sign board */}
      <rect x="440" y="276" width="400" height="44" fill="#171716" />
      <text
        x="640"
        y="306"
        textAnchor="middle"
        fill="#ECEAE4"
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="700"
        fontSize="24"
        letterSpacing="5"
      >
        AMBROS INC. · TAMUNING
      </text>

      {/* Loading bays & office windows */}
      <rect x="348" y="344" width="110" height="86" fill="#2A2927" />
      <rect x="478" y="344" width="110" height="86" fill="#2A2927" />
      <rect x="608" y="344" width="110" height="86" fill="#2A2927" />
      <rect
        x="748"
        y="352"
        width="184"
        height="36"
        fill="#3B3935"
        stroke="#1E1D1B"
        strokeWidth="2"
      />
      <line x1="809" y1="352" x2="809" y2="388" stroke="#1E1D1B" strokeWidth="2" />
      <line x1="870" y1="352" x2="870" y2="388" stroke="#1E1D1B" strokeWidth="2" />

      {/* Subtle architectural elevation scale */}
      <text
        x="72"
        y="76"
        fill="#B9B6B0"
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="600"
        fontSize="16"
        letterSpacing="3.5"
      >
        ARCHIVE PLATE · 1965 TAMUNING FACILITY
      </text>
      <line x1="72" y1="88" x2="380" y2="88" stroke="#B9B6B0" strokeOpacity="0.4" strokeWidth="1" />
    </svg>
  );
}

/**
 * High-contrast architectural elevation plate representing the modern Harmon HQ.
 * Used as the dignified fallback when `hero_now_media` has not yet been uploaded to S3.
 */
export function HarmonHqPlate() {
  return (
    <svg
      viewBox="0 0 1200 600"
      preserveAspectRatio="xMidYMid slice"
      xmlns="http://www.w3.org/2000/svg"
      className="h-full w-full block"
      role="img"
      aria-label="Modern architectural elevation of Ambros Harmon Headquarters in Guam"
    >
      <defs>
        <linearGradient id="guam-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1B1E23" />
          <stop offset="65%" stopColor="#2C3037" />
          <stop offset="100%" stopColor="#3B3A38" />
        </linearGradient>
      </defs>

      <rect width="1200" height="600" fill="url(#guam-sky)" />
      {/* Asphalt forecourt */}
      <rect x="0" y="432" width="1200" height="168" fill="#141414" />
      <line
        x1="0"
        y1="432"
        x2="1200"
        y2="432"
        stroke="#E4E2DD"
        strokeOpacity="0.24"
        strokeWidth="2"
      />

      {/* Harmon HQ Crimson Facade */}
      <rect x="190" y="196" width="840" height="236" fill="#A62B28" />
      <rect x="190" y="196" width="840" height="22" fill={AMBROS_PALETTE.crimson} />
      <rect x="176" y="186" width="868" height="12" fill="#121212" />

      {/* Architectural vertical facade seams */}
      <line
        x1="360"
        y1="218"
        x2="360"
        y2="432"
        stroke="#121212"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <line
        x1="540"
        y1="218"
        x2="540"
        y2="432"
        stroke="#121212"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <line
        x1="720"
        y1="218"
        x2="720"
        y2="432"
        stroke="#121212"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <line
        x1="890"
        y1="218"
        x2="890"
        y2="432"
        stroke="#121212"
        strokeOpacity="0.22"
        strokeWidth="2"
      />

      {/* Entrance canopy with HÅFA ADAI! lintel */}
      <rect x="470" y="314" width="280" height="36" fill="#121212" />
      <text
        x="610"
        y="338"
        textAnchor="middle"
        fill={AMBROS_PALETTE.white}
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="700"
        fontSize="19"
        letterSpacing="4.5"
      >
        HÅFA ADAI!
      </text>
      <rect
        x="498"
        y="350"
        width="224"
        height="82"
        fill="#1E232A"
        stroke="#F6F5F2"
        strokeOpacity="0.35"
        strokeWidth="2"
      />
      <line
        x1="572"
        y1="350"
        x2="572"
        y2="432"
        stroke="#F6F5F2"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      <line
        x1="648"
        y1="350"
        x2="648"
        y2="432"
        stroke="#F6F5F2"
        strokeOpacity="0.25"
        strokeWidth="2"
      />

      {/* Mounted 3D geometric crest emblem on Harmon facade */}
      <g transform="translate(244, 240) scale(0.95)">
        <path
          d="M44 3C57.5 10.5 72 22.5 76.5 40C72 57.5 57.5 69.5 44 77C30.5 69.5 16 57.5 11.5 40C16 22.5 30.5 10.5 44 3Z"
          fill="#121212"
          stroke="#FFFFFF"
          strokeWidth="2.5"
        />
        <rect x="8" y="31" width="72" height="18" fill="#FFFFFF" />
        <text
          x="44"
          y="44"
          textAnchor="middle"
          fill="#121212"
          fontFamily="Oswald, 'Arial Narrow', sans-serif"
          fontWeight="700"
          fontSize="12"
          letterSpacing="1.2"
        >
          AMBROS
        </text>
      </g>

      {/* Modern high-bay distribution wing windows */}
      <rect
        x="780"
        y="256"
        width="210"
        height="44"
        fill="#181C21"
        stroke="#F6F5F2"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      <rect x="780" y="330" width="96" height="102" fill="#232323" />
      <rect x="894" y="330" width="96" height="102" fill="#232323" />

      {/* Elevation caption */}
      <text
        x="1128"
        y="76"
        textAnchor="end"
        fill="#F6F5F2"
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="600"
        fontSize="16"
        letterSpacing="3.5"
      >
        HARMON HQ · GUAM
      </text>
      <line x1="818" y1="88" x2="1128" y2="88" stroke={AMBROS_PALETTE.crimson} strokeWidth="2" />
    </svg>
  );
}
