"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useReducedMotion, useInView } from "@/lib/hooks";
import { BANK_URL } from "@/lib/constants";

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
  // Timers live in a ref so marking the sequence as played doesn't cancel it mid-run.
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timersRef.current.forEach(clearTimeout), []);

  const runSequence = useCallback(() => {
    if (hasPlayed) return;
    setHasPlayed(true);

    if (prefersReducedMotion) {
      setPhase("done");
      return;
    }

    const delay = (ms: number) =>
      new Promise<void>((resolve) => {
        timersRef.current.push(setTimeout(resolve, ms));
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
  }, [hasPlayed, prefersReducedMotion]);

  useEffect(() => {
    if (isInView && !hasPlayed) runSequence();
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
    <section ref={ref} id="bank" className="relative bg-bone py-24 md:py-32 overflow-hidden">
      <div
        aria-hidden="true"
        className="hidden lg:block absolute top-8 left-8 text-ledger/20 font-display text-[8rem] md:text-[12rem] leading-none select-none pointer-events-none"
      >
        03
      </div>

      <div className="container-page relative z-10">
        <h2 className="font-display font-900 display-xl uppercase text-ink mb-6">
          A MANAGER APPROVES.{" "}
          <span className="text-vermilion">THE BANK</span> CONFIRMS.
        </h2>

        <p className="font-body text-lg max-w-2xl text-ink mb-16">
          Bills wait in a separate inbox, already scored and GST-checked, until a Finance Manager approves them. The published rules then lock the payment and send it to the bank. The bank approves or rejects it, and FinGuard shows the answer live on the dashboard and on Bank Details.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
          {/* LEFT panel — Finance Manager approval */}
          <div className="relative bg-bone border-2 border-ink rounded-lg p-8 overflow-hidden">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-ink text-bone flex items-center justify-center font-display font-900 text-sm">
                  FM
                </div>
                <div>
                  <span className="font-mono text-sm font-bold text-ink block">
                    Finance Manager · Approvals
                  </span>
                  <span className="font-mono text-xs text-ink/60">
                    One decision per bill
                  </span>
                </div>
              </div>
              <span className="font-mono text-[11px] px-2.5 py-1 rounded border border-ink/30 bg-white">
                {isAllowed ? "APPROVED" : isUpdated ? "CHECKED" : "IN INBOX"}
              </span>
            </div>

            <div className="space-y-2 mb-8 font-mono text-xs text-ink">
              <p className="font-body text-base font-semibold">
                Shree Ganesh Metals &middot; SGM/2026/0901
              </p>
              <p>Amount: INR 29,500.00 (Subtotal 25,000 + CGST 2,250 + SGST 2,250)</p>
              <p>Supplier GSTIN: 27AABCS1429B1ZU (Maharashtra · Mod-36 OK)</p>
              <p className="text-ink/70">
                Checks:{" "}
                <strong className="text-verify">
                  {isUpdated ? "Score 98/100 · Tier A · GST OK · 0 missing" : "Checking quality & GST…"}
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
              {isAllowed ? "✓ Approved by Finance Manager" : "Approve Bill"}
            </button>
          </div>

          {/* RIGHT panel — bank approval */}
          <div className="relative bg-bone border-2 border-ink rounded-lg p-8 overflow-hidden">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-verify text-ink flex items-center justify-center font-display font-900 text-sm">
                  BANK
                </div>
                <div>
                  <span className="font-mono text-sm font-bold text-ink block">
                    Sandbox Settlement Bank
                  </span>
                  <span className="font-mono text-xs text-ink/60">
                    Approves or rejects each payment
                  </span>
                </div>
              </div>
              <span className="font-mono text-[11px] px-2.5 py-1 rounded border border-verify bg-verify/15 text-ink">
                {isDone ? "APPROVED BY BANK" : showAutoApproved ? "YET TO APPROVE" : "NOT SENT YET"}
              </span>
            </div>

            <div className="space-y-2 mb-8 font-mono text-xs text-ink">
              <p className={qualityChecked ? "text-ink" : "text-ink/40"}>
                {qualityChecked ? "✓" : "…"} Rules passed: spend cap, duplicates, payee bank details
              </p>
              <p className={showAutoApproved ? "text-ink" : "text-ink/40"}>
                {showAutoApproved ? "✓" : "…"} Payment locked &amp; INR 29,500.00 set aside
              </p>
              <p className={digestLocked ? "text-ink" : "text-ink/40"}>
                {digestLocked ? "✓" : "…"} Sent to bank · {isDone ? "the bank approved it" : "waiting for the bank to approve"}
              </p>
              <p className="text-ink/60">
                {isDone ? (
                  <>🔒 sha256:d4a1…8bc2 · bank ref sim_9x8…w2k</>
                ) : (
                  <>Digest: sha256:d4a1…8bc2</>
                )}
              </p>
              <a
                href={BANK_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block mt-3 font-mono text-xs font-bold uppercase tracking-wider text-vermilion hover:text-ink transition-colors"
              >
                Try it: open the demo bank ↗
              </a>
            </div>

            {isDone && (
              <div
                className={`mt-4 flex justify-start pointer-events-none lg:mt-0 lg:absolute lg:right-6 lg:bottom-6 ${
                  !prefersReducedMotion
                    ? "stamp-slam"
                    : ""
                }`}
              >
                <div className="border-4 border-verify text-verify font-display font-900 uppercase text-2xl md:text-3xl px-6 py-3 -rotate-6 bg-bone/90 rounded text-center leading-tight">
                  APPROVED
                  <br />
                  <span className="text-sm font-mono">BY BANK</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
