export interface NetlifyEdgeContext {
  next: () => Promise<Response>;
}

export interface OgMetaPayload {
  title: string;
  description: string;
  image: string | null;
}

const TOBACCO_STATUTORY_DESCRIPTION =
  "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). 21+ only.";

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Resolves Open Graph metadata for non-JS social unfurlers (WhatsApp, iMessage, Slack) on
 * `/brands/*` and `/events/*`. Spec v8 §4.0: no age gate, so these are plain neutral cards
 * with no image (unfurls travel beyond the brand pages, where alcohol imagery may show).
 *
 * - `/brands/tobacco`: corporate-text-only title + Guam 11 GCA Ch. 6 notice, strictly ZERO og:image.
 * - `/brands/:slug` and `/events/:slug`: neutral Ambros portfolio / events copy, no og:image.
 */
export function resolveOgMetaForPath(pathname: string): OgMetaPayload | null {
  const normalized = pathname.replace(/\/+$/, "").toLowerCase();

  if (normalized === "/brands/tobacco") {
    return {
      title: "Tobacco Division · Ambros Inc.",
      description: TOBACCO_STATUTORY_DESCRIPTION,
      image: null,
    };
  }

  if (normalized.startsWith("/events/") && normalized.length > "/events/".length) {
    return {
      title: "Events · Ambros Inc.",
      description: "Community and signature events from Ambros Inc. across Guam and the islands.",
      image: null,
    };
  }

  if (normalized.startsWith("/brands/") && normalized.length > "/brands/".length) {
    return {
      title: "Our brands · Ambros Inc.",
      description: "The brands Ambros Inc. distributes in Guam, Saipan, Palau and American Samoa.",
      image: null,
    };
  }

  return null;
}

export function injectOgMetaIntoHtml(html: string, meta: OgMetaPayload): string {
  const safeTitleText = escapeHtmlText(meta.title);
  const safeTitleAttr = escapeHtmlAttribute(meta.title);
  const safeDescAttr = escapeHtmlAttribute(meta.description);

  // Strip any existing OG/Twitter/description tags we are about to replace so unfurlers never see duplicates
  let output = html
    .replace(
      /<meta\s+[^>]*property=["']og:(?:title|description|image(?::[a-z]+)?|type)["'][^>]*>\s*/gi,
      "",
    )
    .replace(/<meta\s+[^>]*name=["']twitter:(?:card|title|description|image)["'][^>]*>\s*/gi, "")
    .replace(/<meta\s+[^>]*name=["']description["'][^>]*>\s*/gi, "");

  if (/<title>[\s\S]*?<\/title>/i.test(output)) {
    output = output.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitleText}</title>`);
  } else {
    output = output.replace(/<\/head>/i, `  <title>${safeTitleText}</title>\n  </head>`);
  }

  const metaTags = [
    `<meta name="description" content="${safeDescAttr}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${safeTitleAttr}" />`,
    `<meta property="og:description" content="${safeDescAttr}" />`,
    `<meta name="twitter:card" content="${meta.image ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${safeTitleAttr}" />`,
    `<meta name="twitter:description" content="${safeDescAttr}" />`,
  ];

  if (meta.image) {
    const safeImageAttr = escapeHtmlAttribute(meta.image);
    metaTags.push(`<meta property="og:image" content="${safeImageAttr}" />`);
    metaTags.push(`<meta name="twitter:image" content="${safeImageAttr}" />`);
  }

  return output.replace(/<\/head>/i, `    ${metaTags.join("\n    ")}\n  </head>`);
}

export default async function handler(
  request: Request,
  context: NetlifyEdgeContext,
): Promise<Response> {
  const response = await context.next();
  if (!response.ok) {
    return response;
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/html")) {
    return response;
  }

  const url = new URL(request.url);
  const meta = resolveOgMetaForPath(url.pathname);
  if (!meta) {
    return response;
  }

  const html = await response.text();
  const updatedHtml = injectOgMetaIntoHtml(html, meta);
  const headers = new Headers(response.headers);
  headers.delete("content-length");

  return new Response(updatedHtml, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
