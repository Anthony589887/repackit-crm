import type { Lead } from "./db";

export type Priority = "high" | "normal" | "low";

export function calculatePriority(
  lead: Pick<
    Lead,
    | "icp"
    | "email"
    | "email_verified"
    | "instagram_handle"
    | "subscribers"
    | "about_page_fetched"
    | "ig_bio_fetched"
  >,
): Priority {
  let score = 0;

  if (lead.icp === "icp1") score += 3;
  if (lead.icp === "icp3") score += 2;
  if (lead.icp === "icp2") score += 1;

  // Email scoring tiered by verification state
  if (lead.email) {
    if (lead.email_verified === "valid") score += 2;
    else if (
      lead.email_verified === "catch-all" ||
      lead.email_verified === "unknown"
    )
      score += 0;
    else score += 1; // not yet verified
  }
  if (lead.instagram_handle) score += 2;
  if (lead.email && lead.instagram_handle) score += 1;

  if (lead.subscribers >= 5_000 && lead.subscribers <= 30_000) score += 2;
  else if (lead.subscribers >= 1_000 && lead.subscribers < 5_000) score += 1;

  if (lead.about_page_fetched && lead.ig_bio_fetched) score += 1;

  if (score >= 8) return "high";
  if (score >= 4) return "normal";
  return "low";
}
