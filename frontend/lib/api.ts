import type {
  Campaign,
  CampaignDetail,
  CampaignLeadMarker,
  CampaignTemplate,
  Contact,
  ContactStatus,
  EmailAccount,
  FollowupSettings,
  GeocodeResult,
  JobFeedSettings,
  JobLead,
  Profile,
  TemplateSettings,
} from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

class ApiError extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.detail || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export function geocode(query: string): Promise<GeocodeResult> {
  return request("/api/geocode", { method: "POST", body: JSON.stringify({ query }) });
}

export function getTemplate(): Promise<TemplateSettings> {
  return request("/api/template");
}

export interface ProfileDefaults {
  default_batch_size: number;
  default_city_radius_km: number;
  default_daily_cap: number;
}

export function getProfile(): Promise<ProfileDefaults> {
  return request("/api/profile");
}

export function saveProfileDefaults(defaults: ProfileDefaults): Promise<ProfileDefaults> {
  return request("/api/profile", { method: "POST", body: JSON.stringify(defaults) });
}

export function saveTemplate(template: TemplateSettings): Promise<TemplateSettings> {
  return request("/api/template", { method: "POST", body: JSON.stringify(template) });
}

export interface CreateCampaignParams {
  state_name: string;
  cities: { name: string; lat: number; lon: number; population: number | null }[];
  business_type: string;
  batch_size: number;
  city_radius_km: number;
  daily_cap: number;
  portfolio_link: string;
  sender_name: string;
  templates: Record<string, CampaignTemplate>;
}

export function createCampaign(params: CreateCampaignParams): Promise<Campaign> {
  return request("/api/campaigns", { method: "POST", body: JSON.stringify(params) });
}

export function listCampaigns(): Promise<Campaign[]> {
  return request("/api/campaigns");
}

export function getCampaign(id: string): Promise<CampaignDetail> {
  return request(`/api/campaigns/${id}`);
}

export function getCampaignLeads(id: string): Promise<CampaignLeadMarker[]> {
  return request(`/api/campaigns/${id}/leads`);
}

export function campaignWsUrl(id: string): string {
  return `${API_URL.replace(/^http/, "ws")}/ws/campaigns/${id}`;
}

export function pauseCampaign(id: string): Promise<Campaign> {
  return request(`/api/campaigns/${id}/pause`, { method: "POST" });
}

export function resumeCampaign(id: string): Promise<Campaign> {
  return request(`/api/campaigns/${id}/resume`, { method: "POST" });
}

export function stopCampaign(id: string): Promise<Campaign> {
  return request(`/api/campaigns/${id}/stop`, { method: "POST" });
}

export function deleteCampaign(id: string): Promise<{ deleted: boolean }> {
  return request(`/api/campaigns/${id}`, { method: "DELETE" });
}

export function getAllCampaignLeads(): Promise<CampaignLeadMarker[]> {
  return request("/api/campaigns/leads");
}

export function listContacts(status?: ContactStatus): Promise<Contact[]> {
  return request(`/api/contacts${status ? `?status=${status}` : ""}`);
}

export function updateContact(
  id: string,
  params: { status?: ContactStatus; notes?: string }
): Promise<Contact> {
  return request(`/api/contacts/${id}`, { method: "PATCH", body: JSON.stringify(params) });
}

export function checkRepliesNow(): Promise<{ newly_replied: number }> {
  return request("/api/contacts/check-replies", { method: "POST" });
}

export function getFollowupSettings(): Promise<FollowupSettings> {
  return request("/api/contacts/followup-settings");
}

export function saveFollowupSettings(settings: FollowupSettings): Promise<FollowupSettings> {
  return request("/api/contacts/followup-settings", { method: "POST", body: JSON.stringify(settings) });
}

export function listJobLeads(status?: string): Promise<JobLead[]> {
  return request(`/api/jobs${status ? `?status=${status}` : ""}`);
}

export function getJobFeedSettings(): Promise<JobFeedSettings> {
  return request("/api/jobs/settings");
}

export function saveJobFeedSettings(settings: JobFeedSettings): Promise<JobFeedSettings> {
  return request("/api/jobs/settings", { method: "POST", body: JSON.stringify(settings) });
}

export function getResumeStatus(): Promise<{ exists: boolean }> {
  return request("/api/jobs/resume-status");
}

export function checkJobsNow(): Promise<{ new: number; applied: number; skipped_disabled?: boolean }> {
  return request("/api/jobs/check-now", { method: "POST" });
}

// --- Account (per-user email connection + resume) ---

export function getEmailAccount(): Promise<EmailAccount> {
  return request("/api/account/email");
}

export function saveEmailAccount(params: {
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_password: string;
  smtp_from_name: string;
  imap_host: string;
  imap_port: number;
}): Promise<EmailAccount> {
  return request("/api/account/email", { method: "POST", body: JSON.stringify(params) });
}

export function disconnectEmailAccount(): Promise<EmailAccount> {
  return request("/api/account/email", { method: "DELETE" });
}

export function getAccountProfile(): Promise<Profile> {
  return request("/api/account/profile");
}

export function saveAccountProfile(profile: Profile): Promise<Profile> {
  return request("/api/account/profile", { method: "POST", body: JSON.stringify(profile) });
}

export function getAccountResumeStatus(): Promise<{ exists: boolean }> {
  return request("/api/account/resume");
}

export async function uploadResume(file: File): Promise<{ exists: boolean }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_URL}/api/account/resume`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export function deleteResume(): Promise<{ exists: boolean }> {
  return request("/api/account/resume", { method: "DELETE" });
}

export { ApiError };
