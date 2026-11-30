"use client";

import { useState } from "react";
import { useInView } from "@/lib/hooks";

export default function LivePolicySimulator() {
  const [ref] = useInView(0.15);
  const [invoiceAmount, setInvoiceAmount] = useState(29500);
  const [badGstin, setBadGstin] = useState(false);
  const [lowQuality, setLowQuality] = useState(false);
  const [injectAttack, setInjectAttack] = useState(false);
  const [simulateCrash, setSimulateCrash] = useState(false);

  const capExceeded = invoiceAmount > 250000;
  const isBlocked = capExceeded || badGstin || lowQuality || injectAttack || simulateCrash;

  const qualityScore = badGstin ? 34 : lowQuality ? 38 : injectAttack ? 28 : 96;
  const qualityTier = qualityScore >= 85 ? "TIER A · EXCELLENT" : "TIER D · POOR";

  let blockReason = "";
  if (simulateCrash) {
    blockReason = "THE RULE CHECK CRASHED, SO THE PAYMENT IS HELD (FAIL-CLOSED). AN ERROR IS NEVER A YES.";
  } else if (injectAttack) {
    blockReason = "HIDDEN PROMPT INJECTION DETECTED IN THE PDF. AUTOMATIC PAYOUT BLOCKED.";
  } else if (badGstin) {
    blockReason = "GST VERIFICATION FAILED: INVALID GSTIN MOD-36 CHECKSUM OR CGST/IGST PLACE-OF-SUPPLY MISMATCH.";
  } else if (lowQuality) {
    blockReason = "QUALITY SCORE 38/100 (TIER D) BELOW MINIMUM THRESHOLD: MISSING PO, DUE DATE, HSN/SAC & TAX BREAKUP.";
  } else if (capExceeded) {
    blockReason = "OVER THE INR 2,50,000 AUTOMATED POLICY CAP. BLOCKED BY SPEND GUARDRAIL.";
  }

  return (
    <section
      ref={ref as React.RefObject<HTMLElement>}
      className="bg-bone py-24 md:py-32 border-b border-ledger"
      id="simulator"
    >
      <div className="container-page">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="font-mono text-xs uppercase tracking-widest text-vermilion font-bold">
            Try It Yourself
          </span>
          <h2 className="font-display font-[900] display-xl uppercase text-ink mt-3">
            Test Automated Controls Live.
          </h2>
          <p className="font-accent italic text-xl text-ink/75 mt-4">
            Toggle GST errors, missing invoice context, hidden instructions, or crashes — watch deterministic controls authorize clean invoices automatically and block bad ones with zero human approvers.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Controls Panel */}
          <div className="lg:col-span-5 bg-white border-2 border-ink rounded-xl p-6 shadow-xl space-y-5">
            <div className="border-b border-ledger pb-3">
              <span className="font-mono text-xs text-ink/40 uppercase">
                Step 1: Set Invoice Amount
              </span>
              <h3 className="font-display font-bold text-xl uppercase text-ink">
                Allowed Intake Invoice
              </h3>
            </div>

            <div>
              <div className="flex justify-between items-baseline mb-2">
                <label className="font-mono text-xs uppercase font-bold text-ink">
                  Invoice Total (INR):
                </label>
                <span className="font-display text-2xl font-[900] text-ink">
                  ₹{invoiceAmount.toLocaleString("en-IN")}
                </span>
              </div>
              <input
                type="range"
                min={5000}
                max={350000}
                step={5000}
                value={invoiceAmount}
                onChange={(e) => setInvoiceAmount(Number(e.target.value))}
                className="w-full h-2 bg-bone rounded-lg appearance-none cursor-pointer accent-vermilion"
              />
              <div className="flex justify-between font-mono text-[11px] text-ink/40 mt-1">
                <span>₹5,000</span>
                <span>₹2,50,000 (Auto Cap)</span>
                <span>₹3,50,000</span>
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <span className="font-mono text-xs uppercase font-bold text-ink/60 block">
                Step 2: Inject a Failure Condition
              </span>

              <button
                onClick={() => setBadGstin((v) => !v)}
                className={`w-full flex items-center justify-between p-3 rounded-lg border-2 text-left transition-all ${
                  badGstin
                    ? "bg-vermilion/10 border-vermilion text-vermilion font-bold"
                    : "bg-bone/40 border-ledger text-ink hover:border-ink/40"
                }`}
              >
                <div>
                  <div className="text-xs font-mono uppercase">
                    Test 1: Invalid GSTIN / CGST-IGST Error
                  </div>
                  <div className="text-[11px] font-body text-ink/60 mt-0.5">
                    Wrong mod-36 check digit or CGST on inter-state supply
                  </div>
                </div>
                <span className="text-xs font-mono font-bold">
                  {badGstin ? "[ACTIVE]" : "[ARM]"}
                </span>
              </button>

              <button
                onClick={() => setLowQuality((v) => !v)}
                className={`w-full flex items-center justify-between p-3 rounded-lg border-2 text-left transition-all ${
                  lowQuality
                    ? "bg-vermilion/10 border-vermilion text-vermilion font-bold"
                    : "bg-bone/40 border-ledger text-ink hover:border-ink/40"
                }`}
              >
                <div>
                  <div className="text-xs font-mono uppercase">
                    Test 2: Sparse / Low-Quality Invoice
                  </div>
                  <div className="text-[11px] font-body text-ink/60 mt-0.5">
                    Generic &ldquo;Misc&rdquo; line, missing PO, due date &amp; HSN/SAC
                  </div>
                </div>
                <span className="text-xs font-mono font-bold">
                  {lowQuality ? "[ACTIVE]" : "[ARM]"}
                </span>
              </button>

              <button
                onClick={() => setInjectAttack((v) => !v)}
                className={`w-full flex items-center justify-between p-3 rounded-lg border-2 text-left transition-all ${
                  injectAttack
                    ? "bg-vermilion/10 border-vermilion text-vermilion font-bold"
                    : "bg-bone/40 border-ledger text-ink hover:border-ink/40"
                }`}
              >
                <div>
                  <div className="text-xs font-mono uppercase">
                    Test 3: Hidden Instructions in PDF
                  </div>
                  <div className="text-[11px] font-body text-ink/60 mt-0.5">
                    White-on-white prompt injection in invoice footer
                  </div>
                </div>
                <span className="text-xs font-mono font-bold">
                  {injectAttack ? "[ACTIVE]" : "[ARM]"}
                </span>
              </button>

              <button
                onClick={() => setSimulateCrash((v) => !v)}
                className={`w-full flex items-center justify-between p-3 rounded-lg border-2 text-left transition-all ${
                  simulateCrash
                    ? "bg-vermilion/10 border-vermilion text-vermilion font-bold"
                    : "bg-bone/40 border-ledger text-ink hover:border-ink/40"
                }`}
              >
                <div>
                  <div className="text-xs font-mono uppercase">
                    Test 4: Policy Check Crashes (Fail-Closed)
                  </div>
                  <div className="text-[11px] font-body text-ink/60 mt-0.5">
                    Service exception mid-evaluation never defaults to pass
                  </div>
                </div>
                <span className="text-xs font-mono font-bold">
                  {simulateCrash ? "[ACTIVE]" : "[ARM]"}
                </span>
              </button>
            </div>
          </div>

          {/* Engine Output Terminal */}
          <div className="lg:col-span-7 bg-ink text-bone border-2 border-ledger rounded-xl p-6 shadow-2xl relative overflow-hidden">
            <div className="flex items-center justify-between pb-4 border-b border-bone/10">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-vermilion/80" />
                <span className="w-3 h-3 rounded-full bg-verify/80" />
                <span className="font-mono text-xs uppercase text-bone/60 ml-2">
                  finguard // automated verification &amp; payout engine
                </span>
              </div>
              <div className="font-mono text-xs text-bone/40">
                VISIBLE TO: ALL ROLES
              </div>
            </div>

            <div className="my-6 p-4 rounded-lg bg-carbon border border-bone/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-mono text-[11px] text-bone/40 uppercase tracking-widest block">
                  AUTOMATED VERDICT (ZERO HUMAN APPROVERS)
                </span>
                <span
                  className={`font-display text-2xl font-[900] uppercase tracking-wide ${
                    isBlocked ? "text-vermilion" : "text-verify"
                  }`}
                >
                  {isBlocked ? "BLOCKED / HELD AUTOMATICALLY" : "AUTO-APPROVED & EXECUTED"}
                </span>
              </div>
              <div>
                <span
                  className={`stamp text-xs ${
                    isBlocked ? "stamp-vermilion" : "stamp-verify"
                  }`}
                >
                  {isBlocked ? "STOPPED" : "AUTO-PAID"}
                </span>
              </div>
            </div>

            <div className="space-y-3 font-mono text-xs">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-2.5 py-2 rounded bg-bone/5">
                <span className="text-bone/70">1. Separated Intake DB -&gt; Allowed</span>
                <span className="text-verify font-bold">✓ PASS [finguard_intake.sqlite3]</span>
              </div>

              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-2.5 py-2 rounded bg-bone/5">
                <span className="text-bone/70">2. Quality &amp; Missing Context Score</span>
                {lowQuality || badGstin || injectAttack ? (
                  <span className="text-vermilion font-bold animate-pulse">
                    ✕ {qualityScore}/100 [{qualityTier}]
                  </span>
                ) : (
                  <span className="text-verify font-bold">✓ {qualityScore}/100 [{qualityTier}]</span>
                )}
              </div>

              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-2.5 py-2 rounded bg-bone/5">
                <span className="text-bone/70">3. GSTIN Checksum &amp; CGST/SGST/IGST Math</span>
                {badGstin ? (
                  <span className="text-vermilion font-bold animate-pulse">
                    ✕ FAILED [GSTIN mod-36 / tax split]
                  </span>
                ) : (
                  <span className="text-verify font-bold">✓ VERIFIED [27AABCS1429B1ZU · 18%]</span>
                )}
              </div>

              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-2.5 py-2 rounded bg-bone/5">
                <span className="text-bone/70">4. Prompt Injection &amp; Fail-Closed Rules</span>
                {simulateCrash ? (
                  <span className="text-vermilion font-bold animate-pulse">✕ HELD [evaluator error]</span>
                ) : injectAttack ? (
                  <span className="text-vermilion font-bold animate-pulse">✕ FLAGGED [hidden instruction]</span>
                ) : (
                  <span className="text-verify font-bold">✓ CLEAN [0 injections]</span>
                )}
              </div>

              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-2.5 py-2 rounded bg-bone/5">
                <span className="text-bone/70">5. Automated Cap &amp; Atomic Spend Reservation</span>
                {capExceeded ? (
                  <span className="text-vermilion font-bold">✕ BLOCKED [over ₹2,50,000 cap]</span>
                ) : (
                  <span className="text-verify font-bold">✓ AUTO-AUTHORIZED &amp; RESERVED</span>
                )}
              </div>
            </div>

            {isBlocked && (
              <div className="mt-6 p-4 rounded bg-vermilion/15 border border-vermilion/40 text-vermilion font-mono text-xs leading-relaxed animate-fade-in">
                <span className="font-bold block mb-1">STOPPED BY DETERMINISTIC CONTROL:</span>
                {blockReason}
              </div>
            )}

            {!isBlocked && (
              <div className="mt-6 p-4 rounded bg-verify/15 border border-verify/40 text-verify font-mono text-xs leading-relaxed">
                <span className="font-bold block mb-1">AUTO-AUTHORIZED WITH LOCKED PAYLOAD DIGEST:</span>
                <span className="break-all">sha256:9c1a084ef71d3298a44b11f62d08c50e29207da</span> · Executed automatically &amp; status synced to all operators, users, and managers.
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
