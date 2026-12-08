/**
 * Inlineable CSS string matching `src/styles.css` for zero-FOUC prerendered HTML injection.
 * Kept self-contained so build plugins can embed it directly into `<head>` without external requests.
 */
export const AGE_GATE_STYLES = `
html[data-age="ok"] #age-gate{display:none!important}
#age-gate{--ag-bg:#121212;--ag-card-bg:#1a1a1a;--ag-card-border:rgba(255,255,255,.14);--ag-text:#fff;--ag-muted:#c9c7c3;--ag-accent:#e22526;--ag-btn-bg:#c81e1f;--ag-btn-text:#fff;--ag-input-bg:#121212;--ag-input-border:rgba(255,255,255,.28);--ag-focus:#fff;--ag-error:#ff8a8a;--ag-ease-out:cubic-bezier(.23,1,.32,1);position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-start;justify-content:center;min-height:100dvh;overflow-y:auto;background-color:var(--ag-bg);color:var(--ag-text);padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.4;box-sizing:border-box}
@media (min-height:680px){#age-gate{align-items:center}}
#age-gate[data-age-theme="current"]{--ag-bg:#f7f8f8;--ag-card-bg:#fff;--ag-card-border:#e2e6e6;--ag-text:#161616;--ag-muted:#4b5252;--ag-accent:#0f766e;--ag-btn-bg:#27ccc0;--ag-btn-text:#161616;--ag-input-bg:#fff;--ag-input-border:#8d9696;--ag-focus:#0f766e;--ag-error:#b91c1c}
#age-gate *,#age-gate *::before,#age-gate *::after{box-sizing:border-box}
@media (prefers-reduced-motion:no-preference){#age-gate[data-age-exiting="true"]{opacity:0;transform:scale(.97);transition:opacity 220ms var(--ag-ease-out),transform 220ms var(--ag-ease-out);pointer-events:none}}
@media (prefers-reduced-motion:reduce){#age-gate[data-age-exiting="true"]{display:none;transition:none}}
#age-gate .ag-card{width:100%;max-width:420px;background-color:var(--ag-card-bg);border:1px solid var(--ag-card-border);border-radius:16px;padding:20px}
#age-gate .ag-brand{margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--ag-accent)}
#age-gate .ag-title{margin:0 0 4px;font-size:22px;font-weight:700;letter-spacing:-.02em;color:var(--ag-text)}
#age-gate .ag-subtitle{margin:0 0 14px;font-size:14px;color:var(--ag-muted)}
#age-gate .ag-fieldset{margin:0;padding:0;border:0}
#age-gate .ag-legend{font-size:14px;font-weight:600;margin-bottom:4px;color:var(--ag-text)}
#age-gate .ag-hint{margin:0 0 10px;font-size:13px;color:var(--ag-muted)}
#age-gate .ag-fields{display:grid;grid-template-columns:1fr 1fr 1.4fr;gap:8px}
#age-gate .ag-field{display:flex;flex-direction:column;gap:4px}
#age-gate .ag-label{font-size:12px;font-weight:600;color:var(--ag-muted)}
#age-gate .ag-input{width:100%;min-height:44px;padding:8px 10px;font-size:16px;font-variant-numeric:tabular-nums;text-align:center;color:var(--ag-text);background-color:var(--ag-input-bg);border:1.5px solid var(--ag-input-border);border-radius:10px;outline:none;transition:border-color 150ms ease}
#age-gate .ag-input:focus{border-color:var(--ag-focus);box-shadow:0 0 0 2px var(--ag-focus)}
#age-gate .ag-input[aria-invalid="true"]{border-color:var(--ag-error)}
#age-gate .ag-error{margin:8px 0 0;min-height:18px;font-size:13px;font-weight:500;color:var(--ag-error)}
#age-gate .ag-remember-wrap{margin:10px 0 12px}
#age-gate .ag-remember{display:inline-flex;align-items:center;gap:8px;font-size:14px;color:var(--ag-text);cursor:pointer}
#age-gate .ag-remember input[type="checkbox"]{width:18px;height:18px;margin:0;accent-color:var(--ag-btn-bg)}
#age-gate .ag-remember-note{margin:2px 0 0 26px;font-size:12px;color:var(--ag-muted)}
#age-gate .ag-submit{width:100%;min-height:46px;padding:10px 16px;border:0;border-radius:10px;background-color:var(--ag-btn-bg);color:var(--ag-btn-text);font-size:16px;font-weight:700;cursor:pointer;transition:transform 160ms var(--ag-ease-out),opacity 160ms ease}
#age-gate .ag-submit:active{transform:scale(.97)}
#age-gate .ag-submit:focus-visible{outline:2px solid var(--ag-focus);outline-offset:2px}
@media (hover:hover) and (pointer:fine){#age-gate .ag-submit:hover{opacity:.92}}
#age-gate .ag-legal{margin:12px 0 0;font-size:12px;color:var(--ag-muted)}
#age-gate .ag-lockout-panel{display:none}
html[data-age="restricted"] #age-gate .ag-form-panel{display:none}
html[data-age="restricted"] #age-gate .ag-lockout-panel{display:block}
#age-gate .ag-lockout-links{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:10px}
#age-gate .ag-lockout-links a{color:var(--ag-text);font-size:14px;font-weight:600;text-decoration:underline;text-underline-offset:3px}
`.trim();
