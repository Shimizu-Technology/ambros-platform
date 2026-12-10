// Same rule as the API's RichTextGuard (api/app/models/concerns/rich_text_fields.rb): an HTML
// tag or comment in stored text means it was pasted as code, not formatted with the toolbar.
// Markdown autolinks such as <https://ambros.com> and <hr@example.com> are not tags.
// A tag name followed by whitespace, "/" (HTML5 allows <svg/onload=...>) or ">", or any "<!"
// (comments, doctype) or "<?" (processing instructions).
const RAW_HTML = /<\/?[a-z][a-z0-9-]*(?:[\s/][^<>]*)?>|<!|<\?/i;

export function containsRawHtml(text: string | null | undefined): boolean {
  return typeof text === "string" && RAW_HTML.test(text);
}
