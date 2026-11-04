"use client";

import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  deleteResume,
  disconnectEmailAccount,
  getAccountProfile,
  getAccountResumeStatus,
  getEmailAccount,
  getProfile,
  getTemplate,
  saveAccountProfile,
  saveEmailAccount,
  saveProfileDefaults,
  saveTemplate,
  uploadResume,
} from "@/lib/api";
import { WORK_TYPE_LABELS, WORK_TYPE_OPTIONS, type EmailAccount, type WorkType } from "@/lib/types";
import { personalize } from "@/lib/personalize";

const PLACEHOLDER_HINT =
  "Placeholders: {{business_name}}, {{business_type}}, {{website}}, {{site_issue}} (one specific thing noticed, e.g. their platform), " +
  "{{audit_bullets}} (every issue found, as a bullet list), {{portfolio_link}}, {{sender_name}}, {{stack}}";

const EXAMPLE_LEAD = {
  name: "Example Business",
  category: "shop",
  website: "https://example-business.com",
  site_issues: "platform_wordpress,no_https",
};

const EMPTY_FORM = {
  smtp_host: "smtp.gmail.com",
  smtp_port: 587,
  smtp_user: "",
  smtp_password: "",
  smtp_from_name: "",
  imap_host: "imap.gmail.com",
  imap_port: 993,
};

const TABS = ["Account", "Work Profile", "Outreach Template", "Campaign Defaults"] as const;
type Tab = (typeof TABS)[number];

export default function ProfilePage() {
  const [tab, setTab] = useState<Tab>("Account");

  // --- Email account ---
  const [account, setAccount] = useState<EmailAccount | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  // --- Resume ---
  const [resumeExists, setResumeExists] = useState<boolean | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Identity (name/portfolio) ---
  const [senderName, setSenderName] = useState("");
  const [portfolioLink, setPortfolioLink] = useState("");
  const [identitySaving, setIdentitySaving] = useState(false);
  const [identitySaved, setIdentitySaved] = useState(false);

  // --- Work profile ---
  const [workTypes, setWorkTypes] = useState<WorkType[]>([]);
  const [otherWorkType, setOtherWorkType] = useState("");
  const [stack, setStack] = useState("");
  const [rolesInput, setRolesInput] = useState("");
  const [skillsInput, setSkillsInput] = useState("");
  const [experienceYears, setExperienceYears] = useState<string>("");
  const [bio, setBio] = useState("");
  const [workSaving, setWorkSaving] = useState(false);
  const [workSaved, setWorkSaved] = useState(false);

  // --- Outreach template ---
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateSaved, setTemplateSaved] = useState(false);

  // --- Campaign defaults ---
  const [batchSize, setBatchSize] = useState(100);
  const [defaultRadiusKm, setDefaultRadiusKm] = useState(8);
  const [dailyCap, setDailyCap] = useState(400);
  const [defaultsSaving, setDefaultsSaving] = useState(false);
  const [defaultsSaved, setDefaultsSaved] = useState(false);

  const load = async () => {
    try {
      const a = await getEmailAccount();
      setAccount(a);
      setForm((prev) => ({
        ...prev,
        smtp_host: a.smtp_host,
        smtp_port: a.smtp_port,
        smtp_user: a.smtp_user ?? "",
        smtp_from_name: a.smtp_from_name,
        imap_host: a.imap_host,
        imap_port: a.imap_port,
      }));
    } catch {
      // transient — leave defaults
    }
    getAccountResumeStatus().then((r) => setResumeExists(r.exists)).catch(() => {});
    getAccountProfile()
      .then((p) => {
        setSenderName(p.sender_name);
        setPortfolioLink(p.portfolio_link);
        setRolesInput(p.roles.join(", "));
        setSkillsInput(p.skills.join(", "));
        setExperienceYears(p.experience_years == null ? "" : String(p.experience_years));
        setBio(p.bio);
        const known = new Set<string>(WORK_TYPE_OPTIONS);
        setWorkTypes(p.work_types.filter((w): w is WorkType => known.has(w)) as WorkType[]);
        setOtherWorkType(p.work_types.filter((w) => !known.has(w)).join(", "));
        setStack(p.stack);
      })
      .catch(() => {});
    getTemplate()
      .then((t) => {
        setSubject(t.subject);
        setBody(t.body);
      })
      .catch(() => {});
    getProfile()
      .then((d) => {
        setBatchSize(d.default_batch_size);
        setDefaultRadiusKm(d.default_city_radius_km);
        setDailyCap(d.default_daily_cap);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, []);

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await saveEmailAccount(form);
      setAccount(saved);
      setForm((prev) => ({ ...prev, smtp_password: "" }));
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Could not save — check your details and try again");
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      const a = await disconnectEmailAccount();
      setAccount(a);
      setForm(EMPTY_FORM);
    } finally {
      setDisconnecting(false);
    }
  };

  const handleUpload = async () => {
    const file = fileInputRef.current?.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const r = await uploadResume(file);
      setResumeExists(r.exists);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteResume = async () => {
    const r = await deleteResume();
    setResumeExists(r.exists);
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setIdentitySaving(true);
    try {
      await saveAccountProfile({
        sender_name: senderName,
        portfolio_link: portfolioLink,
        roles: rolesInput.split(",").map((s) => s.trim()).filter(Boolean),
        skills: skillsInput.split(",").map((s) => s.trim()).filter(Boolean),
        experience_years: experienceYears.trim() === "" ? null : Number(experienceYears),
        bio,
        work_types: [...workTypes, ...otherWorkType.split(",").map((s) => s.trim()).filter(Boolean)],
        stack,
      });
      setIdentitySaved(true);
      setTimeout(() => setIdentitySaved(false), 2000);
    } finally {
      setIdentitySaving(false);
    }
  };

  const handleSaveWork = async (e: React.FormEvent) => {
    e.preventDefault();
    setWorkSaving(true);
    try {
      await saveAccountProfile({
        sender_name: senderName,
        portfolio_link: portfolioLink,
        roles: rolesInput.split(",").map((s) => s.trim()).filter(Boolean),
        skills: skillsInput.split(",").map((s) => s.trim()).filter(Boolean),
        experience_years: experienceYears.trim() === "" ? null : Number(experienceYears),
        bio,
        work_types: [...workTypes, ...otherWorkType.split(",").map((s) => s.trim()).filter(Boolean)],
        stack,
      });
      setWorkSaved(true);
      setTimeout(() => setWorkSaved(false), 2000);
    } finally {
      setWorkSaving(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setTemplateSaving(true);
    try {
      // portfolio_link/sender_name ride along on the same save — the backend
      // stores all four on one row, so leaving them out would blank them.
      await saveTemplate({ subject, body, portfolio_link: portfolioLink, sender_name: senderName });
      setTemplateSaved(true);
      setTimeout(() => setTemplateSaved(false), 2000);
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    setDefaultsSaving(true);
    try {
      await saveProfileDefaults({
        default_batch_size: batchSize,
        default_city_radius_km: defaultRadiusKm,
        default_daily_cap: dailyCap,
      });
      setDefaultsSaved(true);
      setTimeout(() => setDefaultsSaved(false), 2000);
    } finally {
      setDefaultsSaving(false);
    }
  };

  const toggleWorkType = (w: WorkType) => {
    setWorkTypes((prev) => (prev.includes(w) ? prev.filter((x) => x !== w) : [...prev, w]));
  };

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Profile</h1>
        <p className="mt-1.5 text-sm text-slate-500">
          Everything about you and how you work — this is what every campaign, follow-up, and job
          application draws on.
        </p>
      </header>

      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
              tab === t
                ? "border-indigo-600 text-indigo-700 dark:text-indigo-400"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Account" && (
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Identity</h2>
            <form onSubmit={handleSaveIdentity} className="flex flex-col gap-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Your name
                </label>
                <input
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Portfolio link
                </label>
                <input
                  value={portfolioLink}
                  onChange={(e) => setPortfolioLink(e.target.value)}
                  placeholder="https://your-portfolio.com"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={identitySaving}
                  className="self-start rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
                >
                  {identitySaving ? "Saving…" : "Save"}
                </button>
                {identitySaved && <span className="text-sm text-green-600">Saved</span>}
              </div>
            </form>
          </section>

          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:row-span-2">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Email account</h2>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  account?.connected
                    ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                }`}
              >
                {account?.connected ? "Connected" : "Not connected"}
              </span>
            </div>

            {account?.connected && (
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Sending as <span className="font-medium">{account.smtp_user}</span>. Enter a new
                password below and save to reconnect, or disconnect to remove it.
              </p>
            )}

            <p className="text-xs text-slate-500">
              For Gmail: turn on 2-Step Verification, then create an{" "}
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                App Password
              </a>{" "}
              and use that below (not your normal password).
            </p>

            <form onSubmit={handleSaveEmail} className="flex flex-col gap-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Email address
                </label>
                <input
                  type="email"
                  required
                  value={form.smtp_user}
                  onChange={(e) => setForm({ ...form, smtp_user: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  App password
                </label>
                <input
                  type="password"
                  required
                  value={form.smtp_password}
                  onChange={(e) => setForm({ ...form, smtp_password: e.target.value })}
                  placeholder={account?.connected ? "Enter to change" : ""}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Display name (shown as the sender)
                </label>
                <input
                  value={form.smtp_from_name}
                  onChange={(e) => setForm({ ...form, smtp_from_name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="self-start text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
              >
                {showAdvanced ? "Hide" : "Show"} advanced (SMTP/IMAP host & port)
              </button>

              {showAdvanced && (
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 dark:bg-slate-800/60">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">SMTP host</label>
                    <input
                      value={form.smtp_host}
                      onChange={(e) => setForm({ ...form, smtp_host: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">SMTP port</label>
                    <input
                      type="number"
                      value={form.smtp_port}
                      onChange={(e) => setForm({ ...form, smtp_port: Number(e.target.value) })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">IMAP host</label>
                    <input
                      value={form.imap_host}
                      onChange={(e) => setForm({ ...form, imap_host: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">IMAP port</label>
                    <input
                      type="number"
                      value={form.imap_port}
                      onChange={(e) => setForm({ ...form, imap_port: Number(e.target.value) })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              {saveError && <p className="text-sm text-red-600">{saveError}</p>}

              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="self-start rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-500 disabled:opacity-50"
                >
                  {saving ? "Saving…" : account?.connected ? "Save changes" : "Connect"}
                </button>
                {account?.connected && (
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    disabled={disconnecting}
                    className="text-sm font-medium text-red-600 hover:text-red-500 disabled:opacity-50"
                  >
                    {disconnecting ? "Disconnecting…" : "Disconnect"}
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Resume</h2>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  resumeExists
                    ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                }`}
              >
                {resumeExists ? "Uploaded" : "Not uploaded"}
              </span>
            </div>
            <p className="text-sm text-slate-500">
              Attached automatically to every email this app sends — campaigns, follow-ups, and job
              applications (PDF, up to 5MB).
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf"
                className="max-w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm dark:file:bg-slate-800"
              />
              <button
                onClick={handleUpload}
                disabled={uploading}
                className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {uploading ? "Uploading…" : "Upload"}
              </button>
              {resumeExists && (
                <button onClick={handleDeleteResume} className="text-sm font-medium text-red-600 hover:text-red-500">
                  Remove
                </button>
              )}
            </div>
            {uploadError && <p className="text-sm text-red-600">{uploadError}</p>}
          </section>
        </div>
      )}

      {tab === "Work Profile" && (
        <section className="flex flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">
            What kind of work you do and what you bring to it — feeds template personalization
            (including the new <code>{"{{stack}}"}</code> placeholder) and widens job-feed matching.
          </p>
          <form onSubmit={handleSaveWork} className="flex flex-col gap-5">
            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Work type (check all that apply)
                </label>
                <div className="flex flex-col gap-1.5">
                  {WORK_TYPE_OPTIONS.map((w) => (
                    <label key={w} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={workTypes.includes(w)}
                        onChange={() => toggleWorkType(w)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      {WORK_TYPE_LABELS[w]}
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={otherWorkType.trim() !== ""}
                      onChange={(e) => !e.target.checked && setOtherWorkType("")}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Other:
                    <input
                      value={otherWorkType}
                      onChange={(e) => setOtherWorkType(e.target.value)}
                      placeholder="e.g. Content writing, Marketing"
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                    />
                  </label>
                </div>
                <label className="mb-1.5 mt-4 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Stack / tools
                </label>
                <input
                  value={stack}
                  onChange={(e) => setStack(e.target.value)}
                  placeholder="e.g. React, Figma, HubSpot, AWS — whatever tools you use"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="flex flex-col gap-4">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Roles (comma-separated)
                  </label>
                  <input
                    value={rolesInput}
                    onChange={(e) => setRolesInput(e.target.value)}
                    placeholder="e.g. Web Developer, Copywriter, QA Engineer"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Skills (comma-separated)
                  </label>
                  <input
                    value={skillsInput}
                    onChange={(e) => setSkillsInput(e.target.value)}
                    placeholder="e.g. React, SEO, Figma, Manual testing"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Years of experience
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={experienceYears}
                    onChange={(e) => setExperienceYears(e.target.value)}
                    className="w-32 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">Bio</label>
                  <textarea
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    rows={4}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={workSaving}
                className="self-start rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {workSaving ? "Saving…" : "Save"}
              </button>
              {workSaved && <span className="text-sm text-green-600">Saved</span>}
            </div>
          </form>
        </section>
      )}

      {tab === "Outreach Template" && (
        <section className="flex flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">
            The subject and body used for every cold email a campaign sends. Your name, portfolio
            link, and stack from the other tabs are substituted in automatically.
          </p>
          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={handleSaveTemplate} className="flex flex-col gap-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">Subject</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">Body</label>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={10}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
                <p className="mt-1 text-xs text-slate-500">{PLACEHOLDER_HINT}</p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={templateSaving}
                  className="self-start rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
                >
                  {templateSaving ? "Saving…" : "Save template"}
                </button>
                {templateSaved && <span className="text-sm text-green-600">Saved</span>}
              </div>
            </form>

            <div>
              <p className="mb-1 text-sm font-medium text-slate-700 dark:text-slate-300">
                Preview — with a made-up example business
              </p>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-800 dark:bg-slate-950">
                <p className="mb-2 font-semibold">
                  {personalize(
                    subject,
                    EXAMPLE_LEAD,
                    { subject, body, portfolio_link: portfolioLink, sender_name: senderName },
                    stack
                  )}
                </p>
                <p className="whitespace-pre-wrap text-slate-700 dark:text-slate-300">
                  {personalize(
                    body,
                    EXAMPLE_LEAD,
                    { subject, body, portfolio_link: portfolioLink, sender_name: senderName },
                    stack
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {tab === "Campaign Defaults" && (
        <section className="flex flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">
            Pre-filled defaults when launching a new campaign from the Campaigns page — you can
            still override the search radius per-launch.
          </p>
          <form onSubmit={handleSaveDefaults} className="flex flex-col gap-3">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                Batch size (businesses per block)
              </label>
              <input
                type="number"
                min={1}
                value={batchSize}
                onChange={(e) => setBatchSize(Number(e.target.value))}
                className="w-32 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                Default search radius (km)
              </label>
              <input
                type="number"
                min={1}
                value={defaultRadiusKm}
                onChange={(e) => setDefaultRadiusKm(Number(e.target.value))}
                className="w-32 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                Daily send cap
              </label>
              <input
                type="number"
                min={1}
                value={dailyCap}
                onChange={(e) => setDailyCap(Number(e.target.value))}
                className="w-32 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={defaultsSaving}
                className="self-start rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {defaultsSaving ? "Saving…" : "Save"}
              </button>
              {defaultsSaved && <span className="text-sm text-green-600">Saved</span>}
            </div>
          </form>
        </section>
      )}
    </main>
  );
}
