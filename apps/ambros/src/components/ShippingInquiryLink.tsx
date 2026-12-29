import { Link } from "react-router-dom";

export function ShippingInquiryLink({ market }: { market: string }) {
  const query = new URLSearchParams({ door: "general", branch: "guam-hq", market });
  return (
    <Link
      className="text-link inline-flex min-h-11 items-center"
      to={`/contact?${query}#inquiry-form`}
    >
      Ask about shipping to {market}
    </Link>
  );
}
