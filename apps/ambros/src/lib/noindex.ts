/**
 * Asks search engines not to index the page while something that shouldn't be found is showing
 * (an ended promotion's link). Returns the cleanup: the page's own robots tag comes back exactly as
 * it was, or the added one goes.
 */
export function applyNoindex(doc: Document = document): () => void {
  const existing = doc.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (existing) {
    const previous = existing.getAttribute("content");
    // Already noindex (a preview build's "noindex,nofollow"): leave it exactly as it is.
    if (/(^|,)\s*noindex\s*(,|$)/i.test(previous ?? "")) return () => {};
    existing.setAttribute("content", "noindex");
    return () => {
      if (previous === null) existing.removeAttribute("content");
      else existing.setAttribute("content", previous);
    };
  }
  const meta = doc.createElement("meta");
  meta.setAttribute("name", "robots");
  meta.setAttribute("content", "noindex");
  doc.head.appendChild(meta);
  return () => meta.remove();
}
