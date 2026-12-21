/** Longest text a photo or record option shows. */
export const OPTION_LABEL_MAX = 60;

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** Characters as people see them: an emoji (or a letter with its accent) is one, never split. */
function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
}

/**
 * Option text short enough not to widen its select. iOS Safari sizes a select from its longest
 * option and ignores the CSS that caps it, so a 120-character photo description laid the whole
 * page out twice as wide as the phone (a staff report about Homepage). The middle goes, not the end:
 * the start says what it is, and the end usually tells near-identical records apart
 * ("… (open_corporate)", "… 2019").
 */
export function optionLabel(text: string, max = OPTION_LABEL_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = graphemes(clean);
  if (chars.length <= max) return clean;
  const keep = max - 2; // the ellipsis and a space
  const headLength = Math.ceil(keep * 0.65);
  const tailLength = keep - headLength;
  const head = chars.slice(0, headLength).join("").trimEnd();
  const tail = chars
    .slice(chars.length - tailLength)
    .join("")
    .trimStart();
  return `${head}… ${tail}`;
}

/**
 * Shortened labels for every option in one select, never two the same: when two records would
 * read alike, each gets its number ("#12") so staff can't pick the wrong one.
 */
export function uniqueOptionLabels<Id extends string | number>(
  entries: { id: Id; text: string }[],
  max = OPTION_LABEL_MAX,
): Map<Id, string> {
  const withId = (entry: { id: Id; text: string }) => {
    const suffix = ` #${entry.id}`;
    return `${optionLabel(entry.text, max - suffix.length)}${suffix}`;
  };
  const labels = entries.map((entry) => optionLabel(entry.text, max));
  // Two passes: a label given its number can, in theory, meet another record's plain label;
  // after the second pass every repeated label ends in a different record number.
  for (let pass = 0; pass < 2; pass += 1) {
    const counts = new Map<string, number>();
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    entries.forEach((entry, index) => {
      if ((counts.get(labels[index]!) ?? 0) > 1 && !labels[index]!.endsWith(` #${entry.id}`)) {
        labels[index] = withId(entry);
      }
    });
  }
  return new Map(entries.map((entry, index) => [entry.id, labels[index]!]));
}
