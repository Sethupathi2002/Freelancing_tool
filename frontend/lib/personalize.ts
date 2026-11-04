import { ISSUE_PHRASES, type TemplateSettings } from "./types";

// Mirrors the substitution logic in backend/app/services/email_sender.py
// so the on-screen preview matches what actually gets sent.
function auditBullets(siteIssues?: string | null): string {
  if (!siteIssues) return "";
  return siteIssues
    .split(",")
    .map((code) => ISSUE_PHRASES[code.trim()])
    .filter((phrase): phrase is string => Boolean(phrase))
    .map((phrase) => `- ${phrase[0].toUpperCase()}${phrase.slice(1)}`)
    .join("\n");
}

export function personalize(
  text: string,
  lead: { name: string; category: string; website: string; site_issues?: string | null },
  template: TemplateSettings,
  stack: string = ""
) {
  const firstIssue = lead.site_issues?.split(",")[0]?.trim();
  return text
    .replaceAll("{{business_name}}", lead.name || "there")
    .replaceAll("{{business_type}}", lead.category || "")
    .replaceAll("{{website}}", lead.website || "")
    .replaceAll("{{site_issue}}", (firstIssue && ISSUE_PHRASES[firstIssue]) || "")
    .replaceAll("{{audit_bullets}}", auditBullets(lead.site_issues))
    .replaceAll("{{portfolio_link}}", template.portfolio_link)
    .replaceAll("{{sender_name}}", template.sender_name)
    .replaceAll("{{stack}}", stack);
}
