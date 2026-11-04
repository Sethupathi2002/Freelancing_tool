"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ApiError,
  checkJobsNow,
  getAccountProfile,
  getJobFeedSettings,
  getResumeStatus,
  listJobLeads,
  saveJobFeedSettings,
} from "@/lib/api";
import { JOB_LEAD_STATUS_LABELS, JOB_SOURCE_LABELS, type JobFeedSettings, type JobLead, type Profile } from "@/lib/types";

const TIME_FILTERS = {
  "24h": { label: "Last 24 hours", hours: 24 },
  "7d": { label: "Last 7 days", hours: 24 * 7 },
  "30d": { label: "Last 30 days", hours: 24 * 30 },
  all: { label: "All time", hours: null },
} as const;
type TimeFilterKey = keyof typeof TIME_FILTERS;

export default function JobsPage() {
  const [leads, setLeads] = useState<JobLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [timeFilter, setTimeFilter] = useState<TimeFilterKey>("30d");
  const [now, setNow] = useState(() => Date.now());

  const [resume, setResume] = useState<{ exists: boolean } | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);

  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<string | null>(null);

  const [settings, setSettings] = useState<JobFeedSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setLeads(await listJobLeads());
      setNow(Date.now());
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Could not load job leads");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(load, 0);
    getResumeStatus().then(setResume).catch(() => {});
    getAccountProfile().then(setProfile).catch(() => {});
    getJobFeedSettings().then(setSettings).catch(() => {});
    return () => clearTimeout(timer);
  }, []);

  const handleCheckNow = async () => {
    setChecking(true);
    setCheckResult(null);
    try {
      const result = await checkJobsNow();
      setCheckResult(
        result.skipped_disabled
          ? "Job feed is off — enable it above and save first."
          : `${result.new} new lead${result.new === 1 ? "" : "s"} found, ${result.applied} applied`
      );
      await load();
    } catch (err) {
      setCheckResult(err instanceof ApiError ? err.message : "Check failed");
    } finally {
      setChecking(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await saveJobFeedSettings(settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const timeFilterHours = TIME_FILTERS[timeFilter].hours;
  const timeCutoff = timeFilterHours == null ? null : now - timeFilterHours * 60 * 60 * 1000;
  const byTime = timeCutoff == null
    ? leads
    : leads.filter((l) => new Date((l.posted_at ?? l.discovered_at) + "Z").getTime() >= timeCutoff);
  const visible = statusFilter === "all" ? byTime : byTime.filter((l) => l.status === statusFilter);
  const counts = {
    found: byTime.filter((l) => l.status === "found").length,
    applied: byTime.filter((l) => l.status === "applied").length,
    failed: byTime.filter((l) => l.status === "failed").length,
    no_email: byTime.filter((l) => l.status === "no_email").length,
  };

  const profileEmpty = profile !== null && profile.roles.length === 0 && profile.skills.length === 0;

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-6 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Jobs</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-500">
            Continuously watches RemoteOK, Remotive, We Work Remotely, and Hacker News&rsquo;s
            freelancer thread for postings matching your profile — auto-applies with your resume
            and portfolio when an email is found, otherwise shows the listing for manual apply.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={timeFilter}
            onChange={(e) => {
              setTimeFilter(e.target.value as TimeFilterKey);
              setNow(Date.now());
            }}
            className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
          >
            {Object.entries(TIME_FILTERS).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <button
            onClick={handleCheckNow}
            disabled={checking}
            className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
          >
            {checking ? "Checking…" : "Check now"}
          </button>
        </div>
      </header>
      <p className="text-xs text-slate-500">
        The time filter looks at postings already discovered by the feed — it fills in over time as
        the feed keeps running (or you click &ldquo;Check now&rdquo;), not a one-time month-long
        backfill from each source.
      </p>
      {checkResult && <p className="text-sm text-slate-500">{checkResult}</p>}

      {resume && !resume.exists && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-300">
          No resume uploaded yet — applications will still send (using your portfolio link) but
          without a resume attached.{" "}
          <Link href="/" className="font-medium underline underline-offset-2">
            Upload one in Profile
          </Link>
          .
        </p>
      )}

      {settings && (
        <section className="flex flex-col gap-3 rounded-xl border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={settings.job_feed_enabled}
                onChange={(e) => setSettings({ ...settings, job_feed_enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Enable the job feed
            </label>
            <p className="mt-1 text-xs text-slate-500">
              Matches against your Profile roles, skills &amp; work type —{" "}
              <Link href="/" className="font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">
                edit those in Profile
              </Link>
              .
            </p>
            {profileEmpty && (
              <p className="mt-1 text-xs text-amber-700">
                Your profile has no roles or skills yet, so nothing will match. Add some in{" "}
                <Link href="/" className="font-medium underline underline-offset-2">
                  Profile
                </Link>
                .
              </p>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
              Application subject
            </label>
            <input
              value={settings.job_application_subject}
              onChange={(e) => setSettings({ ...settings, job_application_subject: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
              Application body
            </label>
            <textarea
              value={settings.job_application_body}
              onChange={(e) => setSettings({ ...settings, job_application_body: e.target.value })}
              rows={7}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
            />
            <p className="mt-1 text-xs text-slate-500">
              Placeholders: {"{{job_title}}"}, {"{{company_name}}"}, {"{{portfolio_link}}"}, {"{{sender_name}}"}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleSaveSettings}
              disabled={saving}
              className="self-start rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            {saved && <span className="text-sm text-emerald-600">Saved</span>}
          </div>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        {(["all", "found", "applied", "no_email", "failed"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
              statusFilter === s
                ? "bg-indigo-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            }`}
          >
            {s === "all" ? `All (${byTime.length})` : `${JOB_LEAD_STATUS_LABELS[s]} (${counts[s]})`}
          </button>
        ))}
      </div>

      {loadError && <p className="text-sm text-red-600">{loadError}</p>}
      {loading ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-slate-500">No job leads yet — enable the feed above and hit &ldquo;Check now.&rdquo;</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Listing</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Matched</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Posted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visible.map((lead) => (
                <tr key={lead.id} className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 align-top">
                    <a href={lead.url} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">
                      {lead.title}
                    </a>
                    <div className="text-xs text-slate-500">{lead.company}</div>
                    {lead.error && <div className="mt-1 text-xs text-amber-600">{lead.error}</div>}
                  </td>
                  <td className="px-4 py-3 align-top text-slate-500">{JOB_SOURCE_LABELS[lead.source] ?? lead.source}</td>
                  <td className="px-4 py-3 align-top text-slate-500">{lead.matched_keyword}</td>
                  <td className="px-4 py-3 align-top">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        lead.status === "applied"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                          : lead.status === "failed"
                            ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"
                            : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {JOB_LEAD_STATUS_LABELS[lead.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top text-slate-500">
                    {lead.posted_at
                      ? new Date(lead.posted_at + "Z").toLocaleDateString()
                      : `${new Date(lead.discovered_at + "Z").toLocaleDateString()} (discovered)`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
