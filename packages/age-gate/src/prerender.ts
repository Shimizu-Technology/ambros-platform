import { RESPONSIBILITY_URL, type AgeGateConfig } from "./types.js";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders the prerendered opaque `#age-gate` overlay markup (co-signed Q5 D1/D2/D5).
 * Must be placed as the first child of `<body>`, paired with `inert` on `#app`.
 */
export function renderAgeGateMarkup(config: AgeGateConfig): string {
  const theme = config.theme ?? config.appId;
  const brandName = escapeHtml(config.brandName);
  const heading = escapeHtml(config.heading ?? "Verify your age to continue");
  const subtitle = escapeHtml(
    config.subtitle ?? `You must be ${config.minAge} or older to view this content.`,
  );
  const legalNotice = escapeHtml(
    config.legalNotice ??
      `You must be of legal drinking age (${config.minAge}+) to view alcohol and tobacco content. Enjoy responsibly. Do not share this content with anyone under ${config.minAge}.`,
  );
  const lockoutHeading = escapeHtml(config.lockoutHeading ?? "Access restricted");
  const lockoutBody = escapeHtml(
    config.lockoutBody ?? `Sorry, you must be ${config.minAge} or older to access this content.`,
  );

  const extraLinks = (config.lockoutLinks ?? [])
    .map((link) => {
      const attrs = link.external ? ' rel="noopener noreferrer"' : "";
      return `<li><a href="${escapeHtml(link.href)}"${attrs}>${escapeHtml(link.label)}</a></li>`;
    })
    .join("");

  return [
    `<div id="age-gate" class="ag-overlay" data-age-theme="${escapeHtml(theme)}" role="dialog" aria-modal="true" aria-labelledby="ag-title" data-nosnippet>`,
    `<div class="ag-card">`,
    `<p class="ag-brand">${brandName}</p>`,
    `<div class="ag-form-panel">`,
    `<h2 id="ag-title" class="ag-title">${heading}</h2>`,
    `<p class="ag-subtitle">${subtitle}</p>`,
    `<form id="ag-form" class="ag-form" action="javascript:void(0)" novalidate>`,
    `<fieldset class="ag-fieldset">`,
    `<legend class="ag-legend">Date of birth</legend>`,
    `<p id="ag-hint" class="ag-hint">Enter MM / DD / YYYY &mdash; we&rsquo;ll move to the next box automatically.</p>`,
    `<div class="ag-fields">`,
    `<div class="ag-field">`,
    `<label class="ag-label" for="ag-month">Month</label>`,
    `<input id="ag-month" class="ag-input" data-ag-field="month" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" placeholder="MM" autocomplete="off" aria-describedby="ag-hint ag-error" />`,
    `</div>`,
    `<div class="ag-field">`,
    `<label class="ag-label" for="ag-day">Day</label>`,
    `<input id="ag-day" class="ag-input" data-ag-field="day" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" placeholder="DD" autocomplete="off" aria-describedby="ag-hint ag-error" />`,
    `</div>`,
    `<div class="ag-field">`,
    `<label class="ag-label" for="ag-year">Year</label>`,
    `<input id="ag-year" class="ag-input" data-ag-field="year" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="YYYY" autocomplete="off" aria-describedby="ag-hint ag-error" />`,
    `</div>`,
    `</div>`,
    `</fieldset>`,
    `<p id="ag-error" class="ag-error" aria-live="polite" aria-atomic="true"></p>`,
    `<div class="ag-remember-wrap">`,
    `<label class="ag-remember"><input id="ag-remember" type="checkbox" autocomplete="off" /><span>Remember me on this device</span></label>`,
    `<p class="ag-remember-note">Do not check on a shared device.</p>`,
    `</div>`,
    `<button id="ag-submit" type="submit" class="ag-submit">Enter</button>`,
    `</form>`,
    `<p class="ag-legal">${legalNotice}</p>`,
    `</div>`,
    `<div class="ag-lockout-panel">`,
    `<h2 id="ag-lockout-title" class="ag-title" tabindex="-1">${lockoutHeading}</h2>`,
    `<p class="ag-subtitle">${lockoutBody}</p>`,
    `<ul class="ag-lockout-links">`,
    `<li><a href="${RESPONSIBILITY_URL}" rel="noopener noreferrer">Responsibility.org</a></li>`,
    extraLinks,
    `</ul>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");
}

/**
 * Preview-only reset button markup (co-signed Q5 D11 & Test #13).
 * Returns an empty string unless `isPreview` is explicitly `true`.
 */
export function renderPreviewResetLink(isPreview: boolean): string {
  if (!isPreview) return "";
  return `<button type="button" data-ag-reset class="ag-reset-link">Reset age gate</button>`;
}
