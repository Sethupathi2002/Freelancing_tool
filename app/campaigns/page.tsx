"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ApiError,
  createCampaign,
  deleteCampaign,
  geocode,
  getEmailAccount,
  getProfile,
  getTemplate,
  listCampaigns,
} from "@/lib/api";
import { CATEGORY_KEYS, type Campaign, type TemplateSettings } from "@/lib/types";

const CityRadiusPreviewMap = dynamic(() => import("@/components/CityRadiusPreviewMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center text-sm text-slate-400">Loading map…</div>
  ),
});

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  running: "Running",
  paused_daily_cap: "Paused — daily cap",
  paused_manual: "Paused",
  stopped: "Stopped",
  completed: "Completed",
};

const ACTIVE_STATUSES = new Set(["running", "paused_daily_cap", "paused_manual"]);

export default function CampaignsPage() {
  const router = useRouter();

  const [existing, setExisting] = useState<Campaign[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [template, setTemplate] = useState<TemplateSettings | null>(null);
  const [profile, setProfile] = useState<{
    default_batch_size: number;
    default_city_radius_km: number;
    default_daily_cap: number;
  } | null>(null);
  const [emailConnected, setEmailConnected] = useState<boolean | null>(null);

  useEffect(() => {
    listCampaigns().then(setExisting).catch(() => {});
    getTemplate().then(setTemplate).catch(() => {});
    getProfile().then(setProfile).catch(() => {});
    getEmailAccount().then((a) => setEmailConnected(a.connected)).catch(() => {});
  }, []);

  const handleDeleteCampaign = async (id: string, name: string) => {
    if (!window.confirm(`Delete the "${name}" campaign? This can't be undone — you can start a fresh one for the same city right after.`)) {
      return;
    }
    setDeletingId(id);
    setDeleteError(null);
    try {
      await deleteCampaign(id);
      setExisting((prev) => prev.filter((c) => c.id !== id));
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Could not delete campaign");
    } finally {
      setDeletingId(null);
    }
  };

  const [cityQuery, setCityQuery] = useState("");
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [resolvedCity, setResolvedCity] = useState<{ lat: number; lon: number; display_name: string } | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // null until the user edits it — falls back to the saved default so it stays
  // in sync with `profile` (which loads async) without needing an effect.
  const [radiusOverrideKm, setRadiusOverrideKm] = useState<number | null>(null);
  const radiusKm = radiusOverrideKm ?? profile?.default_city_radius_km ?? 8;

  const handleLocate = async () => {
    setLocating(true);
    setLocateError(null);
    setResolvedCity(null);
    setConfirming(false);
    try {
      const result = await geocode(cityQuery);
      setResolvedCity(result);
    } catch (err) {
      setLocateError(err instanceof ApiError ? err.message : "Could not find that city");
    } finally {
      setLocating(false);
    }
  };

  const handleLaunch = async () => {
    if (!template || !profile || !resolvedCity) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setLaunching(true);
    setLaunchError(null);
    try {
      const templates = Object.fromEntries(
        CATEGORY_KEYS.map((key) => [key, { subject: template.subject, body: template.body }])
      );
      const campaign = await createCampaign({
        state_name: resolvedCity.display_name,
        cities: [{ name: resolvedCity.display_name, lat: resolvedCity.lat, lon: resolvedCity.lon, population: null }],
        business_type: "all",
        batch_size: profile.default_batch_size,
        city_radius_km: radiusKm,
        daily_cap: profile.default_daily_cap,
        portfolio_link: template.portfolio_link,
        sender_name: template.sender_name,
        templates,
      });
      router.push(`/campaign/${campaign.id}`);
    } catch (err) {
      setLaunchError(err instanceof ApiError ? err.message : "Could not launch campaign");
      setConfirming(false);
    } finally {
      setLaunching(false);
    }
  };

  const activeCount = existing.filter((c) => ACTIVE_STATUSES.has(c.status)).length;
  const totalSent = existing.reduce((sum, c) => sum + c.total_sent, 0);

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-6 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Campaigns</h1>
        <p className="mt-1.5 text-sm text-slate-500">
          Type a city, confirm, launch. Uses your saved template and defaults for everything else —
          watch it work live once it starts.
        </p>
      </header>

      {existing.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Active campaigns</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">{activeCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total sent</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">{totalSent}</p>
          </div>
          <div className="rounded-xl border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total campaigns</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">{existing.length}</p>
          </div>
        </div>
      )}

      {emailConnected === false && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-300">
          Connect your email account before launching —{" "}
          <Link href="/" className="font-medium underline underline-offset-2">
            set it up in Profile
          </Link>
          .
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-5 lg:items-start">
        <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-slate-200/70 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-3">
          <div className="flex min-w-0 gap-2">
            <input
              type="text"
              value={cityQuery}
              onChange={(e) => {
                setCityQuery(e.target.value);
                setResolvedCity(null);
                setConfirming(false);
              }}
              onKeyDown={(e) => e.key === "Enter" && handleLocate()}
              placeholder="e.g. Chennai, India or Austin, TX"
              className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2.5 text-base outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              onClick={handleLocate}
              disabled={locating || !cityQuery.trim()}
              className="shrink-0 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
            >
              {locating ? "Finding…" : "Find city"}
            </button>
          </div>
          {locateError && <p className="text-sm text-red-600">{locateError}</p>}

          {resolvedCity && profile && (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Ready to launch in <span className="font-medium text-slate-900 dark:text-slate-100">{resolvedCity.display_name}</span>.
              </p>
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                <label htmlFor="radiusKm" className="shrink-0">
                  Search radius:
                </label>
                <input
                  id="radiusKm"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={radiusKm}
                  onChange={(e) => setRadiusOverrideKm(Number(e.target.value))}
                  className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-800"
                />
                <span>km around the city center</span>
                <span className="text-slate-400">(~{Math.round(Math.PI * radiusKm * radiusKm).toLocaleString()} km² covered)</span>
              </div>

              <div className="h-72 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 xl:h-96">
                <CityRadiusPreviewMap center={{ lat: resolvedCity.lat, lon: resolvedCity.lon }} radiusKm={radiusKm} />
              </div>

              {launchError && <p className="text-sm text-red-600">{launchError}</p>}
              <div className="flex items-center gap-3">
                <button
                  onClick={handleLaunch}
                  disabled={!template || !profile || !emailConnected || launching || !radiusKm || radiusKm <= 0}
                  className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors disabled:opacity-50 ${
                    confirming ? "bg-red-600 hover:bg-red-500" : "bg-emerald-600 hover:bg-emerald-500"
                  }`}
                >
                  {launching
                    ? "Launching…"
                    : confirming
                      ? `Confirm — launch in ${resolvedCity.display_name}`
                      : "Launch campaign"}
                </button>
                {confirming && (
                  <button onClick={() => setConfirming(false)} className="text-sm font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                    Cancel
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        {existing.length > 0 && (
          <section className="min-w-0 lg:col-span-2">
            <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Your campaigns</h2>
            {deleteError && <p className="mb-2 text-sm text-red-600">{deleteError}</p>}
            <div className="flex max-h-[38rem] flex-col divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/70 bg-white shadow-sm dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {existing.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 px-4 py-3 text-sm transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <Link href={`/campaign/${c.id}`} className="flex flex-1 flex-col gap-0.5 min-w-0">
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">{c.state_name}</span>
                    <span className="text-xs text-slate-500">
                      {STATUS_LABEL[c.status] ?? c.status} &middot; {c.total_sent} sent
                    </span>
                  </Link>
                  {(c.status === "completed" || c.status === "stopped") && (
                    <button
                      onClick={() => handleDeleteCampaign(c.id, c.state_name)}
                      disabled={deletingId === c.id}
                      title="Delete this campaign so you can start a fresh one for the same city"
                      className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/20"
                    >
                      {deletingId === c.id ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
