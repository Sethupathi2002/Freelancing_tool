"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { ApiError, campaignWsUrl, getCampaign, getCampaignLeads, pauseCampaign, resumeCampaign, stopCampaign } from "@/lib/api";
import type { CampaignDetail, CampaignTile, CampaignWsEvent } from "@/lib/types";
import type { CampaignMarker } from "@/components/CampaignProgressMap";
import { LEAD_STATUS_COLOR, LEAD_STATUS_LABEL } from "@/lib/leadStatus";

const CampaignProgressMap = dynamic(() => import("@/components/CampaignProgressMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center text-sm text-slate-400">Loading map…</div>
  ),
});

// WS carries the live updates; this is just a slow reconciliation fallback
// for reconnects / dropped frames (cities table, anything the WS missed).
const POLL_MS = 20000;
const RECONNECT_MS = 2000;
const MAX_LIVE_FEED = 80;
const MAX_TILE_HISTORY = 300;
const MAX_MARKERS = 300;

interface LiveEmailEvent {
  key: string;
  time: string;
  city: string;
  name: string;
  email: string | null;
  status: "sent" | "failed" | "no_email" | "already_contacted";
  error: string | null;
}

function areaPhrase(e: Extract<CampaignWsEvent, { type: "progress" }>): string {
  if (!e.tile) return `in ${e.city}`;
  return `an area ~${e.tile.width_km.toFixed(1)}km wide near ${e.tile.lat.toFixed(2)}°N, ${e.tile.lon.toFixed(2)}°E in ${e.city}`;
}

const PROGRESS_LABEL: Record<string, (e: Extract<CampaignWsEvent, { type: "progress" }>) => string> = {
  searching: (e) => `Searching ${areaPhrase(e)}…`,
  found_in_tile: (e) => `Found ${e.count} businesses in ${areaPhrase(e)}`,
  scraping: (e) => `Scraping ${e.count} businesses for emails in ${areaPhrase(e)}…`,
  splitting: (e) => `${areaPhrase(e)}: too dense, splitting into smaller areas…`,
};

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  running: "Running",
  paused_daily_cap: "Paused — daily cap reached",
  paused_manual: "Paused",
  stopped: "Stopped",
  completed: "Completed",
};

const STATUS_COLOR: Record<string, string> = {
  running: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  paused_daily_cap: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  paused_manual: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  stopped: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  completed: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  draft: "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300",
};

const LOG_LEVEL_COLOR: Record<string, string> = {
  info: "text-slate-600 dark:text-slate-400",
  warning: "text-amber-700 dark:text-amber-400",
  error: "text-red-600 dark:text-red-400",
};

const LOG_LEVEL_DOT: Record<string, string> = {
  info: "bg-slate-300 dark:bg-slate-600",
  warning: "bg-amber-500",
  error: "bg-red-500",
};

function tileKey(t: CampaignTile): string {
  return `${t.lat.toFixed(5)}_${t.lon.toFixed(5)}_${t.width_km.toFixed(5)}`;
}

export default function CampaignDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const [liveLogs, setLiveLogs] = useState<{ level: string; message: string }[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveEmailEvent[]>([]);
  const [currentProgress, setCurrentProgress] = useState<{
    label: string;
    tile?: CampaignTile;
    queueRemaining?: number;
  } | null>(null);
  const [currentTile, setCurrentTile] = useState<CampaignTile | null>(null);
  const [tileHistory, setTileHistory] = useState<Map<string, CampaignTile>>(new Map());
  const [markers, setMarkers] = useState<CampaignMarker[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [leadSearch, setLeadSearch] = useState("");
  const feedKeyRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await getCampaign(id);
        if (!cancelled) {
          setCampaign(data);
          setError(null);
          setLiveLogs([]); // fresh fetch already includes everything up to now
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Could not load campaign");
      }
      try {
        const leads = await getCampaignLeads(id);
        if (!cancelled) {
          // Persisted truth replaces whatever live WS markers accumulated since the
          // last poll — same reconciliation pattern as liveLogs above. This is also
          // what makes the map non-empty on a fresh page load instead of waiting on
          // new WS traffic.
          setMarkers(
            leads.map((l) => ({
              name: l.name,
              category: l.category,
              website: l.website,
              email: l.email,
              lat: l.lat,
              lon: l.lon,
              status: l.status,
            }))
          );
        }
      } catch {
        // non-fatal — live WS markers (if any arrive) still work even if this fails
      }
    };
    load();
    const interval = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      socket = new WebSocket(campaignWsUrl(id));

      socket.onopen = () => setWsConnected(true);

      socket.onmessage = (evt) => {
        const data: CampaignWsEvent = JSON.parse(evt.data);
        if (data.type === "log") {
          setLiveLogs((prev) => [{ level: data.level, message: data.message }, ...prev]);
        } else if (data.type === "progress") {
          const label = PROGRESS_LABEL[data.phase]?.(data);
          if (label) setCurrentProgress({ label, tile: data.tile, queueRemaining: data.queue_remaining });
          if (data.tile) {
            const tile = data.tile;
            setCurrentTile(tile);
            setTileHistory((prev) => {
              const key = tileKey(tile);
              if (prev.has(key)) return prev;
              const next = new Map(prev);
              next.set(key, tile);
              if (next.size > MAX_TILE_HISTORY) {
                const oldest = next.keys().next().value;
                if (oldest !== undefined) next.delete(oldest);
              }
              return next;
            });
          }
        } else if (data.type === "email") {
          feedKeyRef.current += 1;
          setLiveFeed((prev) =>
            [
              {
                key: String(feedKeyRef.current),
                time: new Date().toLocaleTimeString(),
                city: data.city,
                name: data.name,
                email: data.email,
                status: data.status,
                error: data.error,
              },
              ...prev,
            ].slice(0, MAX_LIVE_FEED)
          );
          if (data.lat != null && data.lon != null) {
            setMarkers((prev) =>
              [
                ...prev,
                {
                  name: data.name,
                  email: data.email,
                  lat: data.lat as number,
                  lon: data.lon as number,
                  status: data.status,
                  error: data.error,
                },
              ].slice(-MAX_MARKERS)
            );
          }
        } else if (data.type === "stats") {
          setCampaign((prev) =>
            prev
              ? {
                  ...prev,
                  status: data.status,
                  sent_today: data.sent_today,
                  daily_cap: data.daily_cap,
                  total_found: data.total_found,
                  total_sent: data.total_sent,
                  total_failed: data.total_failed,
                  total_no_email: data.total_no_email,
                  total_already_contacted: data.total_already_contacted,
                }
              : prev
          );
          if (data.queue_remaining != null) {
            setCurrentProgress((prev) => (prev ? { ...prev, queueRemaining: data.queue_remaining } : prev));
          }
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!cancelled) reconnectTimer = setTimeout(connect, RECONNECT_MS);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [id]);

  const runAction = async (fn: (id: string) => Promise<unknown>) => {
    setActionLoading(true);
    setActionError(null);
    try {
      await fn(id);
      const data = await getCampaign(id);
      setCampaign(data);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed");
    } finally {
      setActionLoading(false);
    }
  };

  if (error) {
    return (
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
        <Link href="/campaigns" className="text-sm font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">
          &larr; Back to campaigns
        </Link>
        <p className="text-sm text-red-600">{error}</p>
      </main>
    );
  }

  if (!campaign) {
    return (
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
        <p className="text-sm text-slate-500">Loading…</p>
      </main>
    );
  }

  const citiesDone = campaign.cities.filter((c) => c.status === "done").length;
  const canPause = campaign.status === "running" || campaign.status === "paused_daily_cap";
  const canResume = campaign.status === "paused_manual" || campaign.status === "paused_daily_cap";
  const canStop = !["stopped", "completed"].includes(campaign.status);
  const activeCity = campaign.cities.find((c) => c.status === "in_progress") ?? campaign.cities[0];

  const leadSearchLower = leadSearch.trim().toLowerCase();
  const filteredLeads = leadSearchLower
    ? markers.filter(
        (m) =>
          m.name.toLowerCase().includes(leadSearchLower) ||
          (m.email ?? "").toLowerCase().includes(leadSearchLower)
      )
    : markers;

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-6 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
      <div>
        <Link href="/campaigns" className="text-sm font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">
          &larr; Back to campaigns
        </Link>
      </div>

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">{campaign.state_name}</h1>
          <p className="mt-1.5 text-sm text-slate-500">
            {citiesDone} / {campaign.cities.length} cities done
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${wsConnected ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"}`}
            title={wsConnected ? "Live" : "Reconnecting…"}
          />
          <span className={`rounded-full px-3 py-1 text-sm font-medium ${STATUS_COLOR[campaign.status]}`}>
            {STATUS_LABEL[campaign.status]}
          </span>
        </div>
      </header>

      {campaign.status === "running" && (
        <p className="text-sm text-slate-500">
          {currentProgress ? (
            <>
              {currentProgress.label}
              {currentProgress.queueRemaining != null &&
                ` — ${currentProgress.queueRemaining} area${currentProgress.queueRemaining === 1 ? "" : "s"} left to check`}
            </>
          ) : wsConnected ? (
            "Working…"
          ) : (
            "Connecting to live updates…"
          )}
        </p>
      )}

      <section className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <Stat label="Found" value={campaign.total_found} />
        <Stat label="Sent" value={campaign.total_sent} />
        <Stat
          label="Failed"
          value={campaign.total_failed + campaign.total_no_email}
          sublabel={
            campaign.total_failed + campaign.total_no_email > 0
              ? `${campaign.total_no_email} no email, ${campaign.total_failed} send error${campaign.total_failed === 1 ? "" : "s"}`
              : undefined
          }
        />
        <Stat
          label="Already contacted"
          value={campaign.total_already_contacted}
          sublabel={campaign.total_already_contacted > 0 ? "reached in an earlier campaign/search" : undefined}
        />
        <Stat label="Sent today" value={`${campaign.sent_today} / ${campaign.daily_cap}`} />
      </section>

      {campaign.status === "paused_daily_cap" && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-300">
          Today&rsquo;s send cap is reached. This resumes automatically — no action needed — the next time
          the backend is running on a new day.
        </p>
      )}

      <section className="flex items-center gap-3">
        {canPause && (
          <button
            onClick={() => runAction(pauseCampaign)}
            disabled={actionLoading}
            className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-amber-500 disabled:opacity-50"
          >
            Pause
          </button>
        )}
        {canResume && (
          <button
            onClick={() => runAction(resumeCampaign)}
            disabled={actionLoading}
            className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-500 disabled:opacity-50"
          >
            Resume
          </button>
        )}
        {canStop && (
          <button
            onClick={() => runAction(stopCampaign)}
            disabled={actionLoading}
            className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-red-500 disabled:opacity-50"
          >
            Stop
          </button>
        )}
        {actionError && <p className="text-sm text-red-600">{actionError}</p>}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Coverage map</h2>
        {activeCity ? (
          <>
            <div className="h-[26rem] overflow-hidden rounded-xl border border-slate-200/70 shadow-sm dark:border-slate-800">
              <CampaignProgressMap
                center={{ lat: activeCity.lat, lon: activeCity.lon }}
                radiusKm={campaign.city_radius_km}
                currentTile={currentTile ?? undefined}
                tileHistory={Array.from(tileHistory.values())}
                markers={markers}
              />
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <Legend swatch="border-2 border-dashed border-slate-500" label="Search area" />
              <Legend swatch="bg-slate-400/40" label="Searched" />
              <Legend swatch="bg-indigo-600/40 border border-indigo-600" label="Currently searching" />
              <Legend dot="#16a34a" label="Contacted" />
              <Legend dot="#dc2626" label="Failed" />
              <Legend dot="#64748b" label="No email found" />
              <Legend dot="#6366f1" label="Already contacted" />
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-500">No city location available yet.</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Leads</h2>
          <div className="flex items-center gap-3">
            <input
              type="text"
              value={leadSearch}
              onChange={(e) => setLeadSearch(e.target.value)}
              placeholder="Search by business name or email…"
              className="w-72 rounded-lg border border-slate-300 px-3.5 py-2 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
            />
            <span className="whitespace-nowrap text-xs text-slate-400">
              {filteredLeads.length} of {markers.length}
            </span>
          </div>
        </div>
        <div className="max-h-[36rem] overflow-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/90 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLeads.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    {markers.length === 0 ? "No leads found yet." : "No leads match your search."}
                  </td>
                </tr>
              ) : (
                filteredLeads.map((m, i) => (
                  <tr key={i} className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                      {m.website ? (
                        <a
                          href={m.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-indigo-600 dark:hover:text-indigo-400"
                        >
                          {m.name}
                        </a>
                      ) : (
                        m.name
                      )}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-500">{m.category || "—"}</td>
                    <td className="px-4 py-2.5 text-slate-500">{m.email || "—"}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className="rounded-full px-2 py-0.5 text-xs font-medium"
                        style={{ backgroundColor: `${LEAD_STATUS_COLOR[m.status]}1a`, color: LEAD_STATUS_COLOR[m.status] }}
                      >
                        {LEAD_STATUS_LABEL[m.status]}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Live feed</h2>
            <span className="text-xs text-slate-400">{liveFeed.length} recent</span>
          </div>
          <div className="h-[30rem] overflow-y-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            {liveFeed.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">No activity yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {liveFeed.map((e) => (
                  <li key={e.key} className="flex items-start gap-3 px-4 py-3">
                    <StatusIcon status={e.status} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">{e.name}</p>
                        <span className="shrink-0 text-xs text-slate-400">{e.time}</span>
                      </div>
                      <p className="text-xs text-slate-500">{e.city}</p>
                      <p
                        className={`mt-1 text-xs font-medium ${
                          e.status === "sent"
                            ? "text-emerald-700 dark:text-emerald-400"
                            : e.status === "failed"
                              ? "text-red-600 dark:text-red-400"
                              : e.status === "already_contacted"
                                ? "text-indigo-600 dark:text-indigo-400"
                                : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {e.status === "sent" && `Sent to ${e.email}`}
                        {e.status === "failed" && `Failed — ${e.email}`}
                        {e.status === "no_email" && "No email found"}
                        {e.status === "already_contacted" && `Already contacted — ${e.email}`}
                      </p>
                      {e.error && <p className="mt-0.5 text-xs text-slate-400">{e.error}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Activity</h2>
            <span className="text-xs text-slate-400">{liveLogs.length + campaign.logs.length} entries</span>
          </div>
          <div className="h-[30rem] overflow-y-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            {liveLogs.length === 0 && campaign.logs.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">No activity yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {liveLogs.map((l, i) => (
                  <li key={`live-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                    <LevelDot level={l.level} />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm ${LOG_LEVEL_COLOR[l.level] ?? LOG_LEVEL_COLOR.info}`}>{l.message}</p>
                      <p className="mt-0.5 text-xs text-slate-400">now</p>
                    </div>
                  </li>
                ))}
                {campaign.logs.map((l, i) => (
                  <li key={i} className="flex items-start gap-3 px-4 py-2.5">
                    <LevelDot level={l.level} />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm ${LOG_LEVEL_COLOR[l.level] ?? LOG_LEVEL_COLOR.info}`}>{l.message}</p>
                      <p className="mt-0.5 text-xs text-slate-400">{new Date(l.created_at + "Z").toLocaleString()}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 text-base font-semibold text-slate-900 dark:text-slate-100">Cities</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[500px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">City</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Found</th>
                <th className="px-4 py-3">Sent</th>
                <th className="px-4 py-3">Failed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {campaign.cities.map((c) => (
                <tr key={c.id} className={c.status === "in_progress" ? "bg-indigo-50 dark:bg-indigo-950/30" : undefined}>
                  <td className="px-4 py-2.5">{c.name}</td>
                  <td className="px-4 py-2.5 capitalize text-slate-500">{c.status.replace("_", " ")}</td>
                  <td className="px-4 py-2.5">{c.businesses_found}</td>
                  <td className="px-4 py-2.5">{c.emails_sent}</td>
                  <td className="px-4 py-2.5">{c.emails_failed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

function Stat({ label, value, sublabel }: { label: string; value: string | number; sublabel?: string }) {
  return (
    <div className="rounded-xl border border-slate-200/70 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">{value}</p>
      {sublabel && <p className="mt-0.5 text-xs text-slate-500">{sublabel}</p>}
    </div>
  );
}

function Legend({ swatch, dot, label }: { swatch?: string; dot?: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      {swatch && <span className={`h-3 w-3 rounded-sm ${swatch}`} />}
      {dot && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: dot }} />}
      {label}
    </span>
  );
}

function StatusIcon({ status }: { status: LiveEmailEvent["status"] }) {
  const styles: Record<LiveEmailEvent["status"], string> = {
    sent: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400",
    failed: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400",
    already_contacted: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-400",
    no_email: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
  };
  return (
    <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${styles[status]}`}>
      {status === "sent" && "✓"}
      {status === "failed" && "✗"}
      {status === "already_contacted" && "↺"}
      {status === "no_email" && "–"}
    </span>
  );
}

function LevelDot({ level }: { level: string }) {
  return <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${LOG_LEVEL_DOT[level] ?? LOG_LEVEL_DOT.info}`} />;
}
