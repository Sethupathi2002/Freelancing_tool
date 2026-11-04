"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import {
  ApiError,
  checkRepliesNow,
  getAllCampaignLeads,
  getFollowupSettings,
  listContacts,
  saveFollowupSettings,
  updateContact,
} from "@/lib/api";
import {
  CONTACT_STATUSES,
  CONTACT_STATUS_LABELS,
  type CampaignLeadMarker,
  type CampaignLeadStatus,
  type Contact,
  type ContactStatus,
  type FollowupSettings,
} from "@/lib/types";
import { LEAD_STATUS_COLOR, LEAD_STATUS_LABEL } from "@/lib/leadStatus";

const LEAD_MAP_STATUSES: CampaignLeadStatus[] = ["sent", "failed", "already_contacted", "skipped", "no_email", "found"];

const PipelineMap = dynamic(() => import("@/components/PipelineMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center text-sm text-slate-400">Loading map…</div>
  ),
});

export default function PipelinePage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [leads, setLeads] = useState<CampaignLeadMarker[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ContactStatus | "all">("all");

  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<string | null>(null);

  const [followup, setFollowup] = useState<FollowupSettings | null>(null);
  const [followupSaving, setFollowupSaving] = useState(false);
  const [followupSaved, setFollowupSaved] = useState(false);
  const [showFollowupSettings, setShowFollowupSettings] = useState(false);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listContacts();
      setContacts(data);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Could not load contacts");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // setTimeout defers past this effect's synchronous execution — load()'s first
    // line is a setState call, which the set-state-in-effect lint rule (rightly) flags.
    const timer = setTimeout(load, 0);
    getFollowupSettings().then(setFollowup).catch(() => {});
    getAllCampaignLeads().then(setLeads).catch(() => {});
    return () => clearTimeout(timer);
  }, []);

  const handleCheckReplies = async () => {
    setChecking(true);
    setCheckResult(null);
    try {
      const result = await checkRepliesNow();
      setCheckResult(
        result.newly_replied > 0 ? `${result.newly_replied} new repl${result.newly_replied === 1 ? "y" : "ies"} found` : "No new replies"
      );
      await load();
    } catch (err) {
      setCheckResult(err instanceof ApiError ? err.message : "Check failed");
    } finally {
      setChecking(false);
    }
  };

  const handleStatusChange = async (contact: Contact, status: ContactStatus) => {
    setContacts((prev) => prev.map((c) => (c.id === contact.id ? { ...c, status } : c)));
    try {
      await updateContact(contact.id, { status });
    } catch {
      await load();
    }
  };

  const handleNotesBlur = async (contact: Contact, notes: string) => {
    if (notes === contact.notes) return;
    try {
      await updateContact(contact.id, { notes });
    } catch {
      await load();
    }
  };

  const handleSaveFollowup = async () => {
    if (!followup) return;
    setFollowupSaving(true);
    try {
      await saveFollowupSettings(followup);
      setFollowupSaved(true);
      setTimeout(() => setFollowupSaved(false), 2000);
    } finally {
      setFollowupSaving(false);
    }
  };

  const counts = CONTACT_STATUSES.reduce<Record<string, number>>((acc, s) => {
    acc[s] = contacts.filter((c) => c.status === s).length;
    return acc;
  }, {});
  const visible = statusFilter === "all" ? contacts : contacts.filter((c) => c.status === statusFilter);

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-6 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Pipeline</h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Every contact you&rsquo;ve ever emailed — reply detection updates status automatically;
            everything past &ldquo;replied&rdquo; is yours to set by hand.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCheckReplies}
            disabled={checking}
            className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
          >
            {checking ? "Checking…" : "Check replies now"}
          </button>
          <button
            onClick={() => setShowFollowupSettings((v) => !v)}
            className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Follow-up settings
          </button>
        </div>
      </header>
      {checkResult && <p className="text-sm text-slate-500">{checkResult}</p>}

      {showFollowupSettings && followup && (
        <section className="flex flex-col gap-3 rounded-xl border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={followup.followups_enabled}
              onChange={(e) => setFollowup({ ...followup, followups_enabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Automatically follow up with contacts who haven&rsquo;t replied (off by default)
          </label>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
              Follow-up subject
            </label>
            <input
              value={followup.followup_subject}
              onChange={(e) => setFollowup({ ...followup, followup_subject: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
              Follow-up body
            </label>
            <textarea
              value={followup.followup_body}
              onChange={(e) => setFollowup({ ...followup, followup_body: e.target.value })}
              rows={5}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleSaveFollowup}
              disabled={followupSaving}
              className="self-start rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
            >
              {followupSaving ? "Saving…" : "Save"}
            </button>
            {followupSaved && <span className="text-sm text-emerald-600">Saved</span>}
          </div>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setStatusFilter("all")}
          className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
            statusFilter === "all"
              ? "bg-indigo-600 text-white"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          }`}
        >
          All ({contacts.length})
        </button>
        {CONTACT_STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
              statusFilter === s
                ? "bg-indigo-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            }`}
          >
            {CONTACT_STATUS_LABELS[s]} ({counts[s] ?? 0})
          </button>
        ))}
      </div>

      {leads.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Campaign locations</h2>
            <span className="text-xs text-slate-400">{leads.length} pins across every city you&rsquo;ve searched</span>
          </div>
          <div className="h-[28rem] overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 xl:h-[34rem]">
            <PipelineMap leads={leads} />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
            {LEAD_MAP_STATUSES.map((s) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: LEAD_STATUS_COLOR[s] }} />
                {LEAD_STATUS_LABEL[s]}
              </span>
            ))}
          </div>
        </div>
      )}

      {loadError && <p className="text-sm text-red-600">{loadError}</p>}
      {loading ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-slate-500">No contacts here yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last contacted</th>
                <th className="px-4 py-3">Last reply</th>
                <th className="px-4 py-3">Follow-ups</th>
                <th className="px-4 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visible.map((c) => (
                <ContactRow key={c.id} contact={c} onStatusChange={handleStatusChange} onNotesBlur={handleNotesBlur} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

function ContactRow({
  contact,
  onStatusChange,
  onNotesBlur,
}: {
  contact: Contact;
  onStatusChange: (contact: Contact, status: ContactStatus) => void;
  onNotesBlur: (contact: Contact, notes: string) => void;
}) {
  const [notes, setNotes] = useState(contact.notes);

  return (
    <tr className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40">
      <td className="px-4 py-3 align-top">
        <div className="font-medium text-slate-800 dark:text-slate-200">{contact.name || contact.email}</div>
        <div className="text-xs text-slate-500">{contact.email}</div>
        {contact.category && <div className="text-xs capitalize text-slate-400">{contact.category}</div>}
      </td>
      <td className="px-4 py-3 align-top">
        <select
          value={contact.status}
          onChange={(e) => onStatusChange(contact, e.target.value as ContactStatus)}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
        >
          {CONTACT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {CONTACT_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </td>
      <td className="px-4 py-3 align-top text-slate-500">
        {new Date(contact.last_contacted_at + "Z").toLocaleDateString()}
      </td>
      <td className="px-4 py-3 align-top text-slate-500">
        {contact.last_reply_at ? new Date(contact.last_reply_at + "Z").toLocaleDateString() : "—"}
      </td>
      <td className="px-4 py-3 align-top text-slate-500">{contact.follow_up_count}</td>
      <td className="px-4 py-3 align-top">
        <input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => onNotesBlur(contact, notes)}
          placeholder="Add a note…"
          className="w-48 rounded-md border border-slate-300 px-2 py-1 text-xs outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
        />
      </td>
    </tr>
  );
}
