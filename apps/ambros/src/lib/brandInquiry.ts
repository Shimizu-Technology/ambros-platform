import { useEffect, useState } from "react";
import { fetchPublicBranches, OCEANIA_HUB_LINKS, type PublicBranch } from "./oceania";

export function useBrandBranches(apiBaseUrl: string | undefined, skipRemoteFetch: boolean) {
  const [branches, setBranches] = useState<PublicBranch[]>([]);
  useEffect(() => {
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    void fetchPublicBranches(apiBaseUrl, controller.signal).then((result) => {
      if (!controller.signal.aborted && result.status === "ok") setBranches(result.branches);
    });
    return () => controller.abort();
  }, [apiBaseUrl, skipRemoteFetch]);
  return branches;
}

export function brandInquiryUrl(
  subject: { brand: string } | { q: string },
  branch: string,
  door = "general",
) {
  const params = new URLSearchParams({ door, ...subject });
  if (OCEANIA_HUB_LINKS.some((hub) => hub.slug === branch)) params.set("branch", branch);
  return `/contact?${params}#inquiry-form`;
}

export function inquiryMessage(params: URLSearchParams, branch: string) {
  const topic = (params.get("brand") || params.get("q"))?.trim();
  if (!topic) return "";
  const island = OCEANIA_HUB_LINKS.find((hub) => hub.slug === branch)?.label;
  return `Can you tell me if ${topic} is available${island ? ` on ${island}` : ""}?`;
}
