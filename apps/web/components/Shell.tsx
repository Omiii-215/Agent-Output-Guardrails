"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/app/providers";
import { api } from "@/lib/api";

const NAV = [
  { href: "/", label: "Overview", icon: "grid" },
  { href: "/invoices/status", label: "Invoice Status", icon: "pulse" },
  { href: "/invoices/quality", label: "Quality & GST", icon: "star" },
  { href: "/intake", label: "Auto Intake DB", icon: "database" },
  { href: "/queue", label: "Work queue", icon: "list" },
  { href: "/invoices/new", label: "New invoice", icon: "plus" },
  { href: "/reconciliation", label: "Reconciliation", icon: "arrows" },
  { href: "/policies", label: "Policies", icon: "shield" },
  { href: "/audit", label: "Audit", icon: "history" },
  { href: "/modules", label: "Modules", icon: "layers" },
];

function NavIcon({ name }: { name: string }) {
  const icons: Record<string, ReactNode> = {
    grid: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="1" y="1" width="6" height="6" rx="1" /><rect x="9" y="1" width="6" height="6" rx="1" />
        <rect x="1" y="9" width="6" height="6" rx="1" /><rect x="9" y="9" width="6" height="6" rx="1" />
      </svg>
    ),
    pulse: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="1 8 4 8 6 3 9 13 11 8 15 8" />
      </svg>
    ),
    star: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 1.5l2 4.1 4.5.6-3.2 3.2.8 4.5L8 11.7 3.9 13.9l.8-4.5-3.2-3.2 4.5-.6z" />
      </svg>
    ),
    database: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="8" cy="3.5" rx="6" ry="2.2" />
        <path d="M2 3.5v9c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-9" />
        <path d="M2 8c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2" />
      </svg>
    ),
    list: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <line x1="5" y1="3" x2="15" y2="3" /><line x1="5" y1="8" x2="15" y2="8" /><line x1="5" y1="13" x2="15" y2="13" />
        <circle cx="2" cy="3" r="1" fill="currentColor" /><circle cx="2" cy="8" r="1" fill="currentColor" />
        <circle cx="2" cy="13" r="1" fill="currentColor" />
      </svg>
    ),
    plus: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <line x1="8" y1="3" x2="8" y2="13" /><line x1="3" y1="8" x2="13" y2="8" />
      </svg>
    ),
    arrows: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="4 2 4 14" /><polyline points="2 4 4 2 6 4" />
        <polyline points="12 14 12 2" /><polyline points="10 12 12 14 14 12" />
      </svg>
    ),
    shield: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 1L2 4v4c0 3.5 2.5 6 6 7 3.5-1 6-3.5 6-7V4L8 1z" />
      </svg>
    ),
    history: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="8" cy="8" r="6.5" /><polyline points="8 4 8 8 11 10" />
      </svg>
    ),
    layers: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="8 1 1 5 8 9 15 5" /><polyline points="1 8 8 12 15 8" />
        <polyline points="1 11 8 15 15 11" />
      </svg>
    ),
  };
  return <span className="sidebar-link-icon">{icons[name] ?? null}</span>;
}

type SessionInfo = { subject: string; display_name: string; roles: string[]; capabilities: string[] };

export function useMe() {
  const { session } = useSession();
  return useQuery({
    queryKey: ["session", session?.subject, session?.organizationId],
    queryFn: () => api<SessionInfo>("/v1/session"),
    enabled: !!session,
  });
}

export function Shell({ children }: { children: ReactNode }) {
  const { session, setSession, ready } = useSession();
  const router = useRouter();
  const path = usePathname();
  const me = useMe();

  const isPublic = path === "/login" || path === "/how-it-works";
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (active && window.matchMedia("(max-width: 1023px)").matches) {
      active.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [path, session]);

  useEffect(() => {
    if (ready && !session && !isPublic) router.replace("/login" + window.location.search);
  }, [ready, session, isPublic, router]);

  if (path === "/login") return <>{children}</>;
  if (path === "/how-it-works" && !session) {
    return (
      <div className="min-h-screen" style={{ background: "var(--bg)" }}>
        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
          <div className="mb-6 flex items-center justify-between border-b pb-4" style={{ borderColor: "var(--border)" }}>
            <span className="wordmark text-xl">
              FIN<span>GUARD</span>
            </span>
            <Link href="/login" className="btn btn-secondary text-xs">
              &larr; Back to sign in
            </Link>
          </div>
          {children}
        </div>
      </div>
    );
  }
  if (!ready || !session) return null;

  return (
    <div className="min-h-screen lg:flex">
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <nav aria-label="Main" className="sidebar ink-panel">
        <div className="sidebar-brand">
          <div className="sidebar-brand-name wordmark">
            FIN<span>GUARD</span>
          </div>
          <div className="sidebar-brand-tagline">Automated invoice control desk</div>
        </div>
        <div className="sidebar-nav" ref={navRef}>
          <ul>
            {NAV.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={path === item.href ? "page" : undefined}
                  className="sidebar-link"
                >
                  <NavIcon name={item.icon} />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="sidebar-user">
          <div>
            <div className="sidebar-user-name">{me.data?.display_name ?? session.subject}</div>
            <div className="sidebar-user-role">{me.data?.roles.join(", ").replaceAll("_", " ")}</div>
          </div>
          <button className="btn btn-secondary text-xs lg:mt-3 lg:w-full" onClick={() => setSession(null)}>
            Switch user
          </button>
        </div>
      </nav>
      <main id="main" className="page-content flex-1 space-y-5">
        <div className="notice-banner notice-banner--info">
          <span className="stamp" style={{ flexShrink: 0 }}>Automated Mode</span>
          <span>
            Human approvers removed &mdash; verified invoices pass deterministic Quality, GST &amp; Policy checks for automated authorization (simulated payouts).
          </span>
        </div>
        {children}
      </main>
    </div>
  );
}
