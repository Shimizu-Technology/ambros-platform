/** Longest text a photo or record option shows. */
export const OPTION_LABEL_MAX = 60;

/**
 * Option text short enough not to widen its select. iOS Safari sizes a select from its longest
 * option and ignores the CSS that caps it, so a 120-character photo description laid the whole
 * page out twice as wide as the phone (Leon's Homepage report). Cut at a word, then add "…".
 */
export function optionLabel(text: string, max = OPTION_LABEL_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
