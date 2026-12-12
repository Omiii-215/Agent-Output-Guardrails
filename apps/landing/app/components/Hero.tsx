"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useReducedMotion, useInView } from "@/lib/hooks";
import CtaButton from "./CtaButton";
import MoneyParticles from "./MoneyParticles";
import { BANK_URL } from "@/lib/constants";

const INVOICES = [
  {
    id: "SGM/2026/0901",
    tag: "SCORE 98 · GST OK",
    rotate: "-3deg",
    top: "14%",
    left: "3.5%",
    opacity: 0.24,
  },
  {
    id: "DPC/2026/0904",
    tag: "WAITING FOR BANK",
    rotate: "2.5deg",
    top: "16%",
    right: "4%",
    opacity: 0.26,
  },
  {
    id: "WIS/2026/0903",
    tag: "TIER D · BLOCKED",
    rotate: "-1.5deg",
    bottom: "12%",
    left: "8%",
    opacity: 0.18,
  },
];

type PillarAccent = "verify" | "vermilion";

interface HeroPillar {
  code: string;
  label: string;
  accent: PillarAccent;
  telemetry: string;
  href: string;
  icon: "db" | "score" | "gst" | "auto" | "status";
}

const HERO_PILLARS: HeroPillar[] = [
  {
    code: "01",
    label: "Separate Bill Inbox",
    accent: "verify",
    telemetry:
      "email · upload · vendor portal  ·  kept apart from the books until a manager approves",
    href: "#architecture",
    icon: "db",
  },
  {
    code: "02",
    label: "0–100 Quality Score",
    accent: "verify",
    telemetry:
      "score: 98/100  ·  Tier A (EXCELLENT)  ·  itemized missing-context diagnostics & segregation",
    href: "#capital-interceptor",
    icon: "score",
  },
  {
    code: "03",
    label: "GSTIN & Tax Proof",
    accent: "verify",
    telemetry:
      "gstin: 27AABCS1429B1ZU  ·  mod-36 valid  ·  18% slab  ·  CGST+SGST vs IGST verified",
    href: "#simulator",
    icon: "gst",
  },
  {
    code: "04",
    label: "Manager Approves",
    accent: "vermilion",
    telemetry:
      "one manager decision per bill  ·  then published rules authorize the payment  ·  digest locked",
    href: "#how-it-works",
    icon: "auto",
  },
  {
    code: "05",
    label: "Bank Approves · Live",
    accent: "verify",
    telemetry:
      "bank approves or rejects each payment  ·  \"Approved by bank\" appears live on the dashboard",
    href: "#bank",
    icon: "status",
  },
];

function PillarIcon({ kind }: { kind: HeroPillar["icon"] }) {
  const props = {
    width: 13,
    height: 13,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2.2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "shrink-0",
    "aria-hidden": true,
  };

  switch (kind) {
    case "db":
      return (
        <svg {...props}>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
          <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
        </svg>
      );
    case "score":
      return (
        <svg {...props}>
          <path d="M12 20V10" />
          <path d="M18 20V4" />
          <path d="M6 20v-4" />
        </svg>
      );
    case "gst":
      return (
        <svg {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case "auto":
      return (
        <svg {...props}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      );
    case "status":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="2" />
          <path d="M16.24 7.76a6 6 0 0 1 0 8.49" />
          <path d="M7.76 16.24a6 6 0 0 1 0-8.49" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
          <path d="M4.93 19.07a10 10 0 0 1 0-14.14" />
        </svg>
      );
  }
}

type StampType = "FLAGGED" | "VERIFIED";

export default function Hero() {
  const reducedMotion = useReducedMotion();
  const [heroRef, inView] = useInView(0.15);
  const [revealed, setRevealed] = useState(false);
  const [stampIndex, setStampIndex] = useState<number | null>(null);
  const [stampType, setStampType] = useState<StampType>("FLAGGED");
  const [activePillar, setActivePillar] = useState<number>(0);
  const [pillarPaused, setPillarPaused] = useState(false);
  const stampCycleRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setRevealed(true), 80);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (inView) setRevealed(true);
  }, [inView]);

  const applyStamp = useCallback(() => {
    const cycle = stampCycleRef.current;
    const cardIdx = cycle % 3;
    const type: StampType = cycle % 2 === 0 ? "FLAGGED" : "VERIFIED";
    stampCycleRef.current += 1;

    setStampIndex(cardIdx);
    setStampType(type);
  }, []);

  useEffect(() => {
    if (!revealed) return;

    timerRef.current = setTimeout(() => {
      applyStamp();
      intervalRef.current = setInterval(applyStamp, 4000);
    }, 2000);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [revealed, applyStamp]);

  useEffect(() => {
    if (reducedMotion || pillarPaused) return;
    const id = setInterval(() => {
      setActivePillar((prev) => (prev + 1) % HERO_PILLARS.length);
    }, 3400);
    return () => clearInterval(id);
  }, [reducedMotion, pillarPaused]);

  const currentPillar = HERO_PILLARS[activePillar];

  return (
    <>
      <section
        ref={heroRef as React.RefObject<HTMLElement>}
        className={`relative min-h-screen flex items-center justify-center pt-20 pb-12 md:pt-24 md:pb-16 bg-bone ledger-lines overflow-hidden ${reducedMotion ? "reduced-motion" : ""}`}
      >
        {/* Ambient finance falling notes & currency */}
        <MoneyParticles theme="light" count={18} />

        {/* Invoice Cards (decorative) */}
        {INVOICES.map((inv, i) => {
          const posStyle: React.CSSProperties = {
            transform: `rotate(${inv.rotate})`,
            opacity: inv.opacity,
            ...(inv.top ? { top: inv.top } : {}),
            ...(inv.bottom ? { bottom: inv.bottom } : {}),
            ...(inv.left ? { left: inv.left } : {}),
            ...(inv.right ? { right: inv.right } : {}),
          };

          const isStamped = stampIndex === i;

          return (
            <div
              key={inv.id}
              aria-hidden="true"
              className="absolute hidden md:block w-[185px] h-[240px] lg:w-[240px] lg:h-[310px] bg-white border border-ink/15 shadow-lg rounded-lg p-4 lg:p-6 z-0 pointer-events-none"
              style={posStyle}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <p className="font-mono text-[11px] lg:text-xs font-bold text-carbon/75">
                  {inv.id}
                </p>
              </div>
              <p className="font-mono text-[9px] lg:text-[10px] tracking-wider uppercase text-carbon/50 mb-3">
                {inv.tag}
              </p>
              <div className="space-y-2 lg:space-y-3">
                <div className="h-2 bg-carbon/10 rounded w-full" />
                <div className="h-2 bg-carbon/10 rounded w-4/5" />
                <div className="h-2 bg-carbon/10 rounded w-3/5" />
                <div className="h-px bg-carbon/20 my-2 lg:my-3" />
                <div className="h-2 bg-carbon/10 rounded w-full" />
                <div className="h-2 bg-carbon/10 rounded w-2/3" />
              </div>

              {isStamped && (
                <div
                  className={`absolute inset-0 flex items-center justify-center ${reducedMotion ? "stamp-appear is-stamped" : "stamp-slam"}`}
                >
                  <span
                    className={`stamp ${stampType === "FLAGGED" ? "stamp-vermilion" : "stamp-verify"}`}
                  >
                    {stampType}
                  </span>
                </div>
              )}
            </div>
          );
        })}

        {/* Content */}
        <div className="relative z-10 w-full min-w-0 text-center px-4 sm:px-6 max-w-6xl mx-auto">
          {/* Editorial Live Eyebrow */}
          <div
            className={`inline-flex items-center gap-2.5 px-3.5 py-1.5 mb-5 rounded-full bg-ink text-bone border border-ink shadow-[3px_3px_0_rgba(12,12,13,0.18)] font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.14em] subline-fade ${revealed ? "is-visible" : ""}`}
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-verify opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-verify" />
            </span>
            <span className="hidden sm:inline">Checked by code</span>
            <span className="hidden sm:inline text-bone/30">│</span>
            <span className="hidden sm:inline">Approved by a manager</span>
            <span className="sm:hidden whitespace-nowrap">Manager approves</span>
            <span className="text-bone/30">│</span>
            <span className="hidden sm:inline text-verify font-bold">Confirmed by the bank</span>
            <span className="sm:hidden whitespace-nowrap text-verify font-bold">Bank confirms</span>
          </div>

          {/* Headline */}
          <h1 className="font-display font-900 uppercase leading-[0.92] tracking-tight text-ink">
            <span
              className={`block display-hero md:whitespace-nowrap headline-reveal ${revealed ? "is-visible" : ""}`}
            >
              AUTOMATE YOUR WHOLE
            </span>
            <span
              className={`block display-hero md:whitespace-nowrap mt-1 md:mt-2 headline-reveal-delayed ${revealed ? "is-visible" : ""}`}
            >
              FINANCE{" "}
              <span className="text-vermilion">PROCESS.</span>
            </span>
          </h1>

          {/* Subline */}
          <p
            className={`font-accent italic text-[1.15rem] leading-snug md:text-[1.45rem] max-w-2xl mx-auto mt-4 md:mt-5 opacity-85 text-ink subline-fade ${revealed ? "is-visible" : ""}`}
          >
            From the moment a bill arrives to the bank&rsquo;s approval, FinGuard
            collects it, scores it, checks the GST and bank details, pays it by
            your rules and records every step. Your manager just approves.
          </p>

          {/* Stylish Guardrail Stamp Strip */}
          <div
            className={`mt-6 max-w-6xl mx-auto subline-fade ${revealed ? "is-visible" : ""}`}
            onMouseEnter={() => setPillarPaused(true)}
            onMouseLeave={() => setPillarPaused(false)}
          >
            <div className="flex flex-wrap items-center justify-center gap-2">
              {HERO_PILLARS.map((pillar, idx) => {
                const isActive = idx === activePillar;
                const isVermilion = pillar.accent === "vermilion";

                return (
                  <a
                    key={pillar.code}
                    href={pillar.href}
                    onMouseEnter={() => setActivePillar(idx)}
                    onFocus={() => setActivePillar(idx)}
                    className={[
                      "group relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border-[1.5px] font-mono text-[10.5px] font-bold uppercase tracking-wider",
                      "transition-all duration-200 ease-out cursor-pointer select-none",
                      isActive
                        ? isVermilion
                          ? "bg-ink text-bone border-ink -translate-y-0.5 shadow-[3px_3px_0_#FF3B1F]"
                          : "bg-ink text-bone border-ink -translate-y-0.5 shadow-[3px_3px_0_#19D27A]"
                        : "bg-bone/95 text-ink border-ink/85 shadow-[2px_2px_0_#0C0C0D] hover:-translate-y-0.5 hover:bg-ink hover:text-bone",
                    ].join(" ")}
                  >
                    <span
                      className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-sm transition-colors ${
                        isActive
                          ? isVermilion
                            ? "bg-vermilion text-white"
                            : "bg-verify text-ink"
                          : "bg-ink/10 text-ink/65 group-hover:bg-bone/15 group-hover:text-bone"
                      }`}
                    >
                      {pillar.code}
                    </span>
                    <span
                      className={
                        isActive
                          ? isVermilion
                            ? "text-vermilion"
                            : "text-verify"
                          : "text-ink/70 group-hover:text-verify"
                      }
                    >
                      <PillarIcon kind={pillar.icon} />
                    </span>
                    <span className="whitespace-nowrap">{pillar.label}</span>
                  </a>
                );
              })}
            </div>

            {/* Live Micro-Telemetry Readout Bar */}
            <div className="mt-3 inline-flex max-w-full items-center gap-2.5 px-4 py-1.5 rounded-md bg-carbon text-bone/90 border border-ink shadow-sm font-mono text-[11px] tracking-wide">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  currentPillar.accent === "vermilion"
                    ? "bg-vermilion"
                    : "bg-verify"
                }`}
              />
              <span
                className={`font-bold uppercase shrink-0 ${
                  currentPillar.accent === "vermilion"
                    ? "text-vermilion"
                    : "text-verify"
                }`}
              >
                [{currentPillar.code}]
              </span>
              <span className="truncate text-bone/85">
                {currentPillar.telemetry}
              </span>
            </div>
          </div>

          {/* CTA Row */}
          <div
            className={`mt-6 md:mt-7 flex flex-wrap items-center justify-center gap-3.5 cta-fade ${revealed ? "is-visible" : ""}`}
          >
            <CtaButton variant="primary" size="lg">
              Open the dashboard →
            </CtaButton>
            <a
              href="#capital-interceptor"
              className="inline-flex items-center gap-2 px-7 py-4 rounded-md border-2 border-ink bg-bone/90 text-ink font-display uppercase font-extrabold tracking-wide text-base shadow-[3px_3px_0_#0C0C0D] hover:bg-ink hover:text-bone hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#FF3B1F] transition-all duration-200"
            >
              See Live Interceptor ↓
            </a>
            <a
              href={BANK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-4 font-mono text-xs font-bold uppercase tracking-wider text-ink underline decoration-vermilion decoration-2 underline-offset-4 hover:text-vermilion transition-colors"
            >
              Open the demo bank ↗
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
