"use client";

import { useState, useEffect, useCallback } from "react";
import { useReducedMotion, useInView } from "@/lib/hooks";

type AnimationPhase =
  | "idle"
  | "collected"
  | "updated"
  | "allowed"
  | "quality-gst"
  | "auto-approved"
  | "lock-digest"
  | "done";

export default function MakerChecker() {
  const prefersReducedMotion = useReducedMotion();
  const [ref, isInView] = useInView({ threshold: 0.3 });
  const [phase, setPhase] = useState<AnimationPhase>("idle");
  const [hasPlayed, setHasPlayed] = useState(false);

  const runSequence = useCallback(() => {
    if (hasPlayed) return;
    setHasPlayed(true);

    if (prefersReducedMotion) {
      setPhase("done");
      return;
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    const delay = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push(setTimeout(resolve, ms));
      });

    (async () => {
      await delay(600);
      setPhase("collected");
      await delay(900);
      setPhase("updated");
      await delay(900);
      setPhase("allowed");
      await delay(900);
      setPhase("quality-gst");
      await delay(900);
      setPhase("auto-approved");
      await delay(700);
      setPhase("lock-digest");
      await delay(500);
      setPhase("done");
    })();

    return () => timers.forEach(clearTimeout);
  }, [hasPlayed, prefersReducedMotion]);

  useEffect(() => {
    if (isInView && !hasPlayed) {
      const cleanup = runSequence();
      return cleanup;
    }
  }, [isInView, hasPlayed, runSequence]);

  const phaseIndex = [
    "idle",
    "collected",
    "updated",
    "allowed",
    "quality-gst",
    "auto-approved",
    "lock-digest",
    "done",
  ].indexOf(phase);

  const isDone = phase === "done";
  const isUpdated = phaseIndex >= 2 || isDone;
  const isAllowed = phaseIndex >= 3 || isDone;
  const qualityChecked = phaseIndex >= 4 || isDone;
  const showAutoApproved = phaseIndex >= 5 || isDone;
  const digestLocked = phaseIndex >= 6 || isDone;

  return (
    <section ref={ref} className="relative bg-bone py-24 md:py-32 overflow-hidden">
      <div
        aria-hidden="true"
        className="hidden lg:block absolute top-8 left-8 text-ledger/20 font-display text-[8rem] md:text-[12rem] leading-none select-none pointer-events-none"
      >
        03
      </div>

      <div className="container-page relative z-10">
        <h2 className="font-display font-900 display-xl uppercase text-ink mb-6">
          SEPARATED INTAKE DB.{" "}
          <span className="text-vermilion">ZERO</span> HUMAN APPROVERS.
        </h2>

        <p className="font-body text-lg max-w-2xl text-ink mb-16">
          Invoices are collected and updated automatically in an isolated staging database. Once allowed, FinGuard scores quality, verifies Indian GST, and authorizes payments deterministically — with live status visible to every operator, user, and manager.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
          {/* LEFT panel — Separated Intake DB */}
          <div className="relative bg-bone border-2 border-ink rounded-lg p-8 overflow-hidden">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-ink text-bone flex items-center justify-center font-display font-900 text-sm">
                  DB
                </div>
                <div>
                  <span className="font-mono text-sm font-bold text-ink block">
                    Separated Intake DB
                  </span>
                  <span className="font-mono text-xs text-ink/60">
                    var/finguard_intake.sqlite3
                  </span>
                </div>
              </div>
              <span className="font-mono text-[11px] px-2.5 py-1 rounded border border-ink/30 bg-white">
                {isAllowed ? "ALLOWED -> CORE" : isUpdated ? "UPDATED (x1)" : "COLLECTED"}
              </span>
            </div>

            <div className="space-y-2 mb-8 font-mono text-xs text-ink">
              <p className="font-body text-base font-semibold">
                Shree Ganesh Metals &middot; SGM/2026/0901
              </p>
              <p>Amount: INR 29,500.00 (Subtotal 25,000 + CGST 2,250 + SGST 2,250)</p>
              <p>Supplier GSTIN: 27AABCS1429B1ZU (Maharashtra · Mod-36 OK)</p>
              <p className="text-ink/70">
                Pre-screen:{" "}
                <strong className="text-verify">
                  {isUpdated ? "Score 98/100 · Tier A Excellent · 0 missing" : "Score 74/100 · missing PO & HSN"}
                </strong>
              </p>
            </div>

            <button
              className={`px-6 py-3 font-display uppercase text-sm rounded transition-all duration-300 ${
                isAllowed
                  ? "bg-verify text-ink"
                  : "bg-ink text-bone"
              }`}
              aria-disabled
              tabIndex={-1}
            >
              {isAllowed ? "✓ Allowed into Core Verification" : "Allow & Verify Invoice"}
            </button>
          </div>

          {/* RIGHT panel — Deterministic Automated Authorization Engine */}
          <div className="relative bg-bone border-2 border-ink rounded-lg p-8 overflow-hidden">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-verify text-ink flex items-center justify-center font-display font-900 text-sm">
                  AUTO
                </div>
                <div>
                  <span className="font-mono text-sm font-bold text-ink block">
                    Automated Policy Engine
                  </span>
                  <span className="font-mono text-xs text-ink/60">
                    No human approver required
                  </span>
                </div>
              </div>
              <span className="font-mono text-[11px] px-2.5 py-1 rounded border border-verify bg-verify/15 text-ink">
                VISIBLE TO ALL ROLES
              </span>
            </div>

            <div className="space-y-2 mb-8 font-mono text-xs text-ink">
              <p className={qualityChecked ? "text-ink" : "text-ink/40"}>
                {qualityChecked ? "✓" : "…"} Quality Score: 98/100 (Tier A · Auto-Ready)
              </p>
              <p className={qualityChecked ? "text-ink" : "text-ink/40"}>
                {qualityChecked ? "✓" : "…"} GST Check: GSTIN Mod-36 + 18% Slab + CGST/SGST Verified
              </p>
              <p className={showAutoApproved ? "text-ink" : "text-ink/40"}>
                {showAutoApproved ? "✓" : "…"} Spend Cap &amp; Duplicate Check: Passed, Budget Reserved
              </p>
              <p className="text-ink/60">
                {digestLocked ? (
                  <>🔒 sha256:d4a1…8bc2 LOCKED &amp; EXECUTED</>
                ) : (
                  <>Digest: sha256:d4a1…8bc2</>
                )}
              </p>
            </div>

            {showAutoApproved && (
              <div
                className={`mt-4 flex justify-start pointer-events-none lg:mt-0 lg:absolute lg:right-6 lg:bottom-6 ${
                  !prefersReducedMotion && phase === "auto-approved"
                    ? "stamp-slam"
                    : ""
                }`}
              >
                <div className="border-4 border-verify text-verify font-display font-900 uppercase text-2xl md:text-3xl px-6 py-3 -rotate-6 bg-bone/90 rounded text-center leading-tight">
                  AUTO-APPROVED
                  <br />
                  <span className="text-sm font-mono">0 HUMAN APPROVERS</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
