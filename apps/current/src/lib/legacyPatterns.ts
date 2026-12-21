import patterns from "../../../../api/config/legacy_reward_patterns.json";

type Pattern = {
  origins: string[];
  path: string;
  query?: string;
  caseInsensitive?: boolean;
  code: string;
};

// Same fixed-width grammar as LegacyRewardCode.compile. Validate before creating a RegExp.
export function compileLegacyPattern({ code, caseInsensitive = false, ...shape }: Pattern) {
  if (
    typeof caseInsensitive !== "boolean" ||
    typeof code !== "string" ||
    !code ||
    code.length > 128
  )
    throw new Error("Invalid legacy Rewards pattern");
  const atom = /(?:[A-Za-z0-9_-]|\[[A-Za-z0-9_-]+\])(?:\{([1-9]\d{0,2})\})?/y;
  let width = 0;
  while (atom.lastIndex < code.length) {
    const match = atom.exec(code);
    if (!match) throw new Error("Unsafe legacy Rewards pattern");
    width += Number(match[1] ?? 1);
    if (width > 128) throw new Error("Legacy Rewards code too long");
  }
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*(?:[A-Za-z0-9_-]+|:code)?$/.test(shape.path))
    throw new Error("Invalid legacy Rewards landing path");
  const pathCode = shape.path.endsWith("/:code");
  if (pathCode === Boolean(shape.query)) throw new Error("Choose a query or a final code segment");
  return { ...shape, regex: new RegExp("^(?:" + code + ")$", caseInsensitive ? "i" : "") };
}

// Also imported by Vite so an unsafe config stops the build.
export const legacyFormats = patterns.map(compileLegacyPattern);
export const legacyPaths = legacyFormats.map((p) => p.path).filter((path) => path !== "/");
