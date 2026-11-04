export interface GeocodeResult {
  lat: number;
  lon: number;
  display_name: string;
}

export interface TemplateSettings {
  subject: string;
  body: string;
  portfolio_link: string;
  sender_name: string;
}

export const ISSUE_PHRASES: Record<string, string> = {
  platform_wordpress:
    "your site is built on WordPress, which can get slow and hard to customize as a business grows",
  platform_wix: "your site is built on Wix's drag-and-drop builder, which has real limits once a business outgrows a template",
  platform_squarespace: "your site is built on Squarespace's template builder, which can be limiting for anything custom",
  platform_godaddy: "your site is built on GoDaddy's website builder, which is fairly limited for a growing business",
  platform_weebly: "your site is built on Weebly, an older drag-and-drop site builder",
  no_https: "your site isn't using a secure HTTPS connection",
  not_mobile_friendly: "your site isn't optimized for mobile visitors",
  outdated_copyright: "your site's copyright notice looks like it hasn't been updated in a while",
};

// --- Campaigns ---

export type CategoryKey = "shop" | "restaurant" | "health" | "office" | "hotel" | "education" | "other";

export const CATEGORY_KEYS: CategoryKey[] = [
  "shop",
  "restaurant",
  "health",
  "office",
  "hotel",
  "education",
  "other",
];

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  shop: "Shops",
  restaurant: "Restaurants & cafes",
  health: "Health",
  office: "Offices",
  hotel: "Hotels",
  education: "Schools & colleges",
  other: "Everything else",
};

export interface CampaignTemplate {
  subject: string;
  body: string;
}

export type CampaignStatus =
  | "draft"
  | "running"
  | "paused_daily_cap"
  | "paused_manual"
  | "stopped"
  | "completed";

export interface CampaignCity {
  id: string;
  name: string;
  lat: number;
  lon: number;
  order_index: number;
  status: "pending" | "in_progress" | "done";
  businesses_found: number;
  emails_sent: number;
  emails_failed: number;
}

export interface CampaignLogEntry {
  created_at: string;
  level: "info" | "warning" | "error";
  message: string;
}

export interface Campaign {
  id: string;
  state_name: string;
  status: CampaignStatus;
  business_type: string;
  batch_size: number;
  city_radius_km: number;
  daily_cap: number;
  sent_today: number;
  sent_today_date: string;
  portfolio_link: string;
  sender_name: string;
  templates: Record<string, CampaignTemplate>;
  current_city_index: number;
  total_found: number;
  total_sent: number;
  total_failed: number;
  total_no_email: number;
  total_already_contacted: number;
  created_at: string;
  updated_at: string;
}

export interface CampaignDetail extends Campaign {
  cities: CampaignCity[];
  logs: CampaignLogEntry[];
}

// --- Pipeline / CRM ---

export type ContactStatus =
  | "contacted"
  | "replied"
  | "interested"
  | "meeting_booked"
  | "won"
  | "lost"
  | "not_interested"
  | "unsubscribed";

export const CONTACT_STATUSES: ContactStatus[] = [
  "contacted",
  "replied",
  "interested",
  "meeting_booked",
  "won",
  "lost",
  "not_interested",
  "unsubscribed",
];

export const CONTACT_STATUS_LABELS: Record<ContactStatus, string> = {
  contacted: "Contacted",
  replied: "Replied",
  interested: "Interested",
  meeting_booked: "Meeting booked",
  won: "Won",
  lost: "Lost",
  not_interested: "Not interested",
  unsubscribed: "Unsubscribed",
};

export interface Contact {
  id: string;
  email: string;
  name: string;
  website: string | null;
  category: string;
  status: ContactStatus;
  notes: string;
  lat: number | null;
  lon: number | null;
  first_contacted_at: string;
  last_contacted_at: string;
  last_reply_at: string | null;
  follow_up_count: number;
  campaign_id: string | null;
}

export interface FollowupSettings {
  followups_enabled: boolean;
  followup_subject: string;
  followup_body: string;
}

// --- Job feed ---

export type JobLeadStatus = "found" | "applied" | "failed" | "no_email";

export const JOB_LEAD_STATUS_LABELS: Record<JobLeadStatus, string> = {
  found: "Found",
  applied: "Applied",
  failed: "Failed",
  no_email: "No email — manual apply",
};

export const JOB_SOURCE_LABELS: Record<string, string> = {
  remoteok: "RemoteOK",
  remotive: "Remotive",
  weworkremotely: "We Work Remotely",
  hn_freelance: "Hacker News",
};

export interface JobLead {
  id: string;
  source: string;
  title: string;
  company: string;
  url: string;
  posted_at: string | null;
  matched_keyword: string;
  email: string | null;
  status: JobLeadStatus;
  error: string | null;
  discovered_at: string;
}

export interface JobFeedSettings {
  job_feed_enabled: boolean;
  job_application_subject: string;
  job_application_body: string;
}

// --- Account (per-user email connection) ---

export interface EmailAccount {
  smtp_host: string;
  smtp_port: number;
  smtp_user: string | null;
  smtp_from_name: string;
  imap_host: string;
  imap_port: number;
  connected: boolean;
}

export type WorkType = "development" | "testing" | "support" | "design";

export const WORK_TYPE_OPTIONS: WorkType[] = ["development", "testing", "support", "design"];

export const WORK_TYPE_LABELS: Record<WorkType, string> = {
  development: "Development",
  testing: "Testing & QA",
  support: "Support & Maintenance",
  design: "Design",
};

export interface Profile {
  roles: string[];
  skills: string[];
  experience_years: number | null;
  bio: string;
  sender_name: string;
  portfolio_link: string;
  work_types: string[];
  stack: string;
}

// --- Campaign live progress (WebSocket) ---

export interface CampaignTile {
  lat: number;
  lon: number;
  width_km: number;
}

export type CampaignLeadStatus = "found" | "no_email" | "skipped" | "already_contacted" | "sent" | "failed";

export interface CampaignLeadMarker {
  id: string;
  name: string;
  category: string;
  website: string | null;
  email: string | null;
  address: string;
  site_issues: string | null;
  lat: number;
  lon: number;
  status: CampaignLeadStatus;
  created_at: string;
}

export type CampaignWsEvent =
  | { type: "log"; level: "info" | "warning" | "error"; message: string }
  | {
      type: "progress";
      phase: "searching" | "found_in_tile" | "scraping" | "splitting";
      city: string;
      count?: number;
      tile?: CampaignTile;
      queue_remaining?: number;
    }
  | {
      type: "email";
      city: string;
      name: string;
      email: string | null;
      status: "sent" | "failed" | "no_email" | "already_contacted";
      error: string | null;
      lat?: number;
      lon?: number;
    }
  | {
      type: "stats";
      status: CampaignStatus;
      sent_today: number;
      daily_cap: number;
      total_found: number;
      total_sent: number;
      total_failed: number;
      total_no_email: number;
      total_already_contacted: number;
      queue_remaining?: number;
    };
