import type { CampaignLeadStatus } from "./types";

// Shared between the per-campaign coverage map and the Pipeline map so a
// given status always reads the same color/label everywhere in the app.
export const LEAD_STATUS_COLOR: Record<CampaignLeadStatus, string> = {
  found: "#94a3b8",
  skipped: "#a855f7",
  already_contacted: "#6366f1",
  sent: "#16a34a",
  failed: "#dc2626",
  no_email: "#64748b",
};

export const LEAD_STATUS_LABEL: Record<CampaignLeadStatus, string> = {
  found: "Found — not yet acted on",
  skipped: "Skipped (unsubscribed)",
  already_contacted: "Already contacted (earlier campaign/search)",
  sent: "Sent",
  failed: "Failed",
  no_email: "No email found",
};
