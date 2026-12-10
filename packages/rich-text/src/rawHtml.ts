// Same rule as the API's RichTextFields (api/app/models/concerns/rich_text_fields.rb); both run
// the shared cases in raw-html-cases.json. The admin toolbar never writes HTML, so a tag,
// comment, doctype or processing instruction in stored text means code was pasted around it.
//
// - Any "<!" or "<?" is refused.
// - A tag is "<" or "</", a letter-led name, then ">" or ASCII whitespace or "/" followed by
//   anything up to a ">". Attribute values may contain "<" (<img alt="<" onerror=...>).
// - Only the text up to the last ">" is searched, so the scan stays linear: every candidate that
//   gets past its name ends at the next ">", which exists.
// - Whitespace is spelled out (space, tab, CR, LF, form feed) so JavaScript and Ruby agree; a
//   non-breaking space is part of the name in HTML, not a separator.
// Markdown autolinks such as <https://ambros.com/a> and <hr@example.com> are not tags, and prose
// such as "a < b > c" is accepted.
const DECLARATION = /<[!?]/;
// Letters are spelled out instead of using a case-insensitive flag: Ruby's /i also folds "ſ"
// (U+017F) and Kelvin sign "K" (U+212A) into ASCII letters, JavaScript's doesn't.
const TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t\r\n\f/][^>]*)?>/;

export function containsRawHtml(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  if (DECLARATION.test(text)) return true;
  const last = text.lastIndexOf(">");
  if (last < 0) return false;
  return TAG.test(text.slice(0, last + 1));
}
