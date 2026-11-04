"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { getEmailAccount } from "@/lib/api";

const LINKS = [
  { href: "/campaigns", label: "Campaigns", icon: CampaignsIcon },
  { href: "/pipeline", label: "Pipeline", icon: PipelineIcon },
  { href: "/jobs", label: "Jobs", icon: JobsIcon },
  { href: "/", label: "Profile", exact: true, icon: ProfileIcon },
];

export default function TopBar() {
  const pathname = usePathname();
  const [connected, setConnected] = useState<boolean | null>(null);
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    getEmailAccount()
      .then((a) => {
        setConnected(a.connected);
        setEmail(a.smtp_user);
      })
      .catch(() => setConnected(null));
  }, []);

  return (
    <nav className="sticky top-0 z-10 border-b border-slate-200/70 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
      <div className="mx-auto flex w-full max-w-[1600px] items-center gap-2 px-6 py-2.5 xl:px-10">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-sm font-bold text-white shadow-sm shadow-indigo-500/30">
          F
        </span>
        <span className="mr-6 hidden text-sm font-semibold text-slate-900 dark:text-slate-100 sm:inline">
          Freelance Lead Generator
        </span>

        <div className="flex items-center gap-1">
          {LINKS.map((link) => {
            const active = link.exact ? pathname === link.href : pathname.startsWith(link.href);
            const Icon = link.icon;
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100"
                }`}
              >
                <Icon
                  className={`h-[17px] w-[17px] shrink-0 ${
                    active ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400"
                  }`}
                />
                <span className="hidden sm:inline">{link.label}</span>
              </Link>
            );
          })}
        </div>

        <div className="ml-auto flex items-center gap-2 text-xs">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              connected === null ? "bg-slate-300 dark:bg-slate-700" : connected ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
            }`}
          />
          {connected === null ? (
            <span className="hidden text-slate-400 md:inline">Checking account…</span>
          ) : connected ? (
            <span className="hidden max-w-[14rem] truncate text-slate-500 dark:text-slate-400 md:inline" title={email ?? undefined}>
              {email}
            </span>
          ) : (
            <Link href="/" className="font-medium text-amber-600 hover:text-amber-500 dark:text-amber-400">
              Connect your email
            </Link>
          )}
        </div>
      </div>
    </nav>
  );
}

type IconProps = { className?: string };

function ProfileIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className={className}>
      <circle cx="12" cy="8" r="3.25" />
      <path d="M5 20c0-3.6 3.13-6.25 7-6.25s7 2.65 7 6.25" strokeLinecap="round" />
    </svg>
  );
}

function CampaignsIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className={className}>
      <path d="M4 12L20 4L14 20L11 13L4 12Z" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function PipelineIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className={className}>
      <path d="M4 5h16l-6.5 7.5v5.5l-3 1.5v-7L4 5Z" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function JobsIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className={className}>
      <rect x="3.25" y="7.5" width="17.5" height="11.5" rx="2" />
      <path d="M8.5 7.5V6a2 2 0 012-2h3a2 2 0 012 2v1.5" strokeLinecap="round" />
      <path d="M3.25 12.75h17.5" />
    </svg>
  );
}
