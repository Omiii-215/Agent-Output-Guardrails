"use client";

import { useState } from "react";
import { useInView } from "@/lib/hooks";

const LAYERS = [
  {
    layerNumber: "LAYER 01",
    name: "Separate Bill Inbox",
    tagline: "Collect and update incoming bills before they touch the books",
    icon: "🛡️",
    badge: "ISOLATED INTAKE DB",
    color: "border-l-vermilion",
    items: [
      {
        title: "Automatic Multi-Channel Collection",
        description:
          "Watch folders, vendor portal feeds, and ERP/email webhooks continuously pull invoices into a physically separate intake database.",
      },
      {
        title: "Content-Hash Update Tracking",
        description:
          "When a vendor revises an invoice, FinGuard detects the changed SHA-256 hash, increments the update count, and re-runs pre-screening automatically.",
      },
      {
        title: "Finance Manager Approval",
        description:
          "Bills stay in the inbox until a Finance Manager approves or rejects them. A manager can let clean Tier A/B bills from a trusted source through automatically.",
      },
      {
        title: "Quarantine & Hidden Instruction Scan",
        description:
          "Every file is fingerprinted, verified, and scanned for white-on-white prompt injection before parsing.",
      },
    ],
  },
  {
    layerNumber: "LAYER 02",
    name: "Quality Scoring & GST Verification",
    tagline: "Segregate by specificity, flag what’s missing, and prove every tax line",
    icon: "⚙️",
    badge: "0–100 SCORE & GST",
    color: "border-l-ink",
    items: [
      {
        title: "0–100 Quality Score & Tier Segregation",
        description:
          "Scores every invoice across 5 weighted dimensions and segregates into Tier A (Excellent), Tier B (Good), Tier C (Fair), and Tier D (Poor).",
      },
      {
        title: "Itemized Missing-Context Diagnostics",
        description:
          "Lists every missing PO, due date, HSN/SAC code, vague line description, or tax split with severity and exact points lost.",
      },
      {
        title: "Indian GSTIN & Tax Compliance Engine",
        description:
          "Validates 15-character GSTIN format, state code, PAN structure, mod-36 checksum, official GST slabs (0–28%), and subtotal + tax = total arithmetic.",
      },
      {
        title: "Intra-State vs Inter-State Tax Split",
        description:
          "Enforces CGST + SGST equality on intra-state supplies and IGST on inter-state supplies — catching mistyped or misrouted tax automatically.",
      },
    ],
  },
  {
    layerNumber: "LAYER 03",
    name: "Locked Payment & Bank Approval",
    tagline: "Rules lock the payment, the bank approves it, everyone sees it live",
    icon: "🏛️",
    badge: "BANK-CONFIRMED",
    color: "border-l-verify",
    items: [
      {
        title: "Rules Authorize, No Second Queue",
        description:
          "After the manager's approval, bills that pass the quality, GST, policy, payee and duplicate checks are authorized by the published rules and locked with a SHA-256 fingerprint.",
      },
      {
        title: "The Bank Approves or Rejects",
        description:
          "Each locked payment goes to the bank and waits. When the bank approves, the dashboard and Bank Details show \"Approved by bank\" live; until then they show \"Yet to approve\".",
      },
      {
        title: "Atomic Spend Reservations & Emergency Stop",
        description:
          "Each payment locks and reserves budget buckets before submission so concurrent payouts never overspend, with an instant kill-switch for admins and managers.",
      },
      {
        title: "Check, Never Resend",
        description:
          "If a bank response times out, FinGuard holds the reservation and reconciles status rather than double-paying.",
      },
    ],
  },
];

export default function ThreeLayers() {
  const [ref, inView] = useInView(0.15);
  const [activeLayer, setActiveLayer] = useState(0);

  return (
    <section
      ref={ref as React.RefObject<HTMLElement>}
      className="bg-bone py-24 md:py-32 border-b border-ledger relative"
      id="architecture"
    >
      <div className="container-page">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="font-mono text-xs uppercase tracking-widest text-vermilion font-bold">
            How It’s Built
          </span>
          <h2 className="font-display font-[900] display-xl uppercase text-ink mt-3">
            Three Layers of Firm Controls.
          </h2>
          <p className="font-accent italic text-xl text-ink/75 mt-4">
            How FinGuard puts firm checks around every bill before it gets near your bank or your books.
          </p>
        </div>

        {/* Layer Selector Tabs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          {LAYERS.map((layer, idx) => (
            <button
              key={layer.layerNumber}
              onClick={() => setActiveLayer(idx)}
              className={`p-5 rounded-xl border-2 text-left transition-all duration-200 ${
                activeLayer === idx
                  ? "bg-white border-ink shadow-xl scale-102"
                  : "bg-bone border-ledger text-ink/70 hover:border-ink/40"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-xs font-bold uppercase text-vermilion">
                  {layer.layerNumber}
                </span>
                <span className="text-2xl">{layer.icon}</span>
              </div>
              <h3 className="font-display font-bold text-xl uppercase text-ink leading-tight">
                {layer.name}
              </h3>
              <p className="font-body text-xs text-ink/60 mt-1">
                {layer.tagline}
              </p>
            </button>
          ))}
        </div>

        {/* Selected Layer Deep-Dive View */}
        <div className="bg-white border-2 border-ink rounded-xl p-8 md:p-12 shadow-2xl relative overflow-hidden transition-all duration-300">
          <div className="flex flex-col md:flex-row md:items-center justify-between pb-6 border-b-2 border-ledger gap-4">
            <div>
              <span className="font-mono text-xs font-bold uppercase text-vermilion">
                {LAYERS[activeLayer].layerNumber} // {LAYERS[activeLayer].badge}
              </span>
              <h3 className="font-display font-[900] text-3xl md:text-4xl uppercase text-ink mt-1">
                {LAYERS[activeLayer].name}
              </h3>
              <p className="font-accent italic text-lg text-ink/70 mt-1">
                {LAYERS[activeLayer].tagline}
              </p>
            </div>
            <div className="stamp stamp-verify text-xs font-bold self-start md:self-auto">
              ENFORCED IN CODE
            </div>
          </div>

          {/* 4 Invariant Features */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mt-8">
            {LAYERS[activeLayer].items.map((item, i) => (
              <div
                key={item.title}
                className="border-l-4 border-ink pl-5 py-2 hover:border-vermilion transition-colors duration-200"
              >
                <span className="font-mono text-xs text-ink/40 uppercase tracking-widest font-bold">
                  CHECK 0{i + 1}
                </span>
                <h4 className="font-display font-bold text-xl uppercase text-ink mt-1">
                  {item.title}
                </h4>
                <p className="font-body text-sm text-ink/70 mt-2 leading-relaxed">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
