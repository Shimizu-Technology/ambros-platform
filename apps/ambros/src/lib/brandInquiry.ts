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

export function cleanTopic(raw: string | null) {
  const text = (raw ?? "").replace(/[\p{Cc}\s]+/gu, " ").trim();
  return Array.from(text).slice(0, 160).join("").trimEnd();
}

export function brandInquiryUrl(
  subject: { brand: string; desk?: string } | { q: string },
  branch: string,
  door = "general",
  market?: string,
) {
  const params = new URLSearchParams({ door });
  const topic = cleanTopic("brand" in subject ? subject.brand : subject.q);
  if (topic) params.set("brand" in subject ? "brand" : "q", topic);
  if (OCEANIA_HUB_LINKS.some((hub) => hub.slug === branch)) params.set("branch", branch);
  if (market) {
    params.set("market", cleanTopic(market));
    params.set("branch", "guam-hq");
  }
  if (topic && "desk" in subject && subject.desk) params.set("desk", subject.desk);
  return `/contact?${params}#inquiry-form`;
}

export function inquiryMessage(params: URLSearchParams, branch: string) {
  const topic = cleanTopic(params.get("brand")) || cleanTopic(params.get("q"));
  if (!topic) return "";
  const island =
    cleanTopic(params.get("market")) || OCEANIA_HUB_LINKS.find((hub) => hub.slug === branch)?.label;
  return `Can you tell me if ${topic} is available${island ? ` on ${island}` : ""}?`;
}
