import { Fragment, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { usePageTitle } from "../lib/pageTitle";

const NOT_FOUND_LINKS = [
  { to: "/", label: "Home" },
  { to: "/about", label: "Our story" },
  { to: "/brands", label: "Brands" },
  { to: "/careers", label: "Careers" },
  { to: "/contact", label: "Contact" },
] as const;

/**
 * A real Not Found page for unknown URLs (it used to redirect to the homepage, which hid
 * broken links and made a typo look like the home page).
 */
export function NotFoundPage() {
  const location = useLocation();
  usePageTitle("Page not found");

  // Keep unknown URLs out of search results even on the production build.
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex";
    meta.dataset.notFound = "true";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  return (
    <div className="page-top pb-16" data-testid="not-found-page">
      <div className="ambros-wrap max-w-3xl space-y-5">
        <p className="kicker">Page not found · 404</p>
        <h1 className="h1 h1--page">We couldn&rsquo;t find that page.</h1>
        <p className="lede">
          The link may be old or mistyped. Nothing at{" "}
          <code className="text-[0.95em] [overflow-wrap:anywhere]">
            /
            {location.pathname
              .slice(1)
              .split(/([/._-])/)
              .map((part, index) => (
                <Fragment key={index}>
                  {part}
                  {index % 2 === 1 && <wbr />}
                </Fragment>
              ))}
          </code>{" "}
          on this site. Try one of these instead, or call the main line at{" "}
          <a href="tel:+16714771826" className="text-link">
            (671) 477-1826
          </a>
          .
        </p>
        <nav aria-label="Pages you can visit">
          <ul className="nf-links">
            {NOT_FOUND_LINKS.map((item) => (
              <li key={item.to}>
                <Link to={item.to}>
                  {item.label} <span aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
