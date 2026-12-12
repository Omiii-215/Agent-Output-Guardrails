export const DASHBOARD_URL =
  process.env.NEXT_PUBLIC_DASHBOARD_URL ?? "http://localhost:3000";

// The demo bank lives on the dashboard. It approves or rejects the payments FinGuard sends.
export const BANK_URL = `${DASHBOARD_URL}/bank`;

export const GITHUB_URL =
  "https://github.com/Omiii-215/Agent-Output-Guardrails";

export const PERSONAS = [
  {
    id: "operator",
    title: "Finance Operator",
    description: "Receives bills by email or upload, checks the details read from each PDF, and watches bank approval on Bank Details.",
    color: "bg-bone text-ink",
    href: null,
  },
  {
    id: "manager",
    title: "Finance Manager",
    description: "Approves or rejects each bill, reviews vendor bank details, and can let clean bills from a trusted source through automatically.",
    color: "bg-verify/10 text-ink",
    href: null,
  },
  {
    id: "policy-author",
    title: "Policy Author",
    description: "Writes the rules that decide which approved bills can be paid without further review.",
    color: "bg-vermilion/10 text-ink",
    href: null,
  },
  {
    id: "auditor",
    title: "Auditor",
    description: "Reads every bill, bank decision and the full history. Changes nothing.",
    color: "bg-ink text-bone",
    href: null,
  },
  {
    id: "admin",
    title: "Admin",
    description: "Manages the team and publishes the rules the Policy Author writes.",
    color: "bg-carbon text-bone",
    href: null,
  },
  {
    id: "bank",
    title: "The Bank (demo)",
    description: "Sandbox Settlement Bank. Sees every payment FinGuard sends and approves or rejects it. FinGuard updates live.",
    color: "bg-vermilion text-white",
    href: "bank",
  },
] as const;

export const PIPELINE_STAGES = [
  {
    id: "upload",
    label: "Auto-Collect",
    detail: "Bills land in a separate inbox, kept out of the books",
    icon: "↑",
  },
  {
    id: "extract",
    label: "Quality Score",
    detail: "0–100 score, missing details & tier A–D",
    icon: "⚙",
  },
  {
    id: "confirm",
    label: "GST Check",
    detail: "GSTIN checksum, slabs & CGST/SGST/IGST",
    icon: "✓",
  },
  {
    id: "verify",
    label: "Manager Approves",
    detail: "Finance Manager approves or rejects the bill",
    icon: "🔒",
  },
  {
    id: "snapshot",
    label: "Freeze",
    detail: "Details locked so they can’t change",
    icon: "❄",
  },
  {
    id: "policy",
    label: "Policy Check",
    detail: "Deterministic rules applied; errors hold it",
    icon: "📋",
  },
  {
    id: "proposal",
    label: "Proposal",
    detail: "Payment request with SHA-256 fingerprint",
    icon: "📝",
  },
  {
    id: "approval",
    label: "Rules Authorize",
    detail: "Payment authorized by published rules, digest locked",
    icon: "✓",
  },
  {
    id: "recheck",
    label: "Re-check",
    detail: "Checked again; money set aside",
    icon: "🔄",
  },
  {
    id: "simulate",
    label: "Sent to Bank",
    detail: "Payment sent to the bank (sandbox, no real money)",
    icon: "▶",
  },
  {
    id: "reconcile",
    label: "Reconcile",
    detail: "No reply? Check, never resend",
    icon: "⚖",
  },
  {
    id: "webhook",
    label: "Bank Approves",
    detail: "Bank approves or rejects; signed reply back",
    icon: "🔔",
  },
  {
    id: "settled",
    label: "Approved by Bank",
    detail: "Shown live on the dashboard and Bank Details",
    icon: "✓",
  },
  {
    id: "audit",
    label: "Audit Export",
    detail: "A record no one can edit, ready to export",
    icon: "📦",
  },
] as const;

export const AUDIT_LOG_LINES = [
  "2026-12-12T10:00:01Z SGM/2026/0901 BILL_RECEIVED source:EMAIL inbox_db:separate hash:sha256:a3f8…c91d",
  "2026-12-12T10:00:02Z SGM/2026/0901 QUALITY_SCORED score:98/100 tier:EXCELLENT missing:0",
  "2026-12-12T10:00:02Z SGM/2026/0901 GST_VERIFIED gstin:27AABCS1429B1ZU checksum:PASS split:CGST+SGST slab:18%",
  "2026-12-12T10:00:03Z SGM/2026/0901 INJECTION_SCAN clean no_embedded_instructions",
  "2026-12-12T10:02:10Z SGM/2026/0901 MANAGER_APPROVED by:manager@acme.test",
  "2026-12-12T10:02:11Z SGM/2026/0901 SNAPSHOT_FROZEN hash:b7e2…f103 immutable:true",
  "2026-12-12T10:02:12Z SGM/2026/0901 POLICY_CHECK rules:10 pass:10 fail:0 crash:0 outcome:PASS",
  "2026-12-12T10:02:13Z SGM/2026/0901 PAYMENT_AUTHORIZED mode:PUBLISHED_RULES digest:sha256:d4a1…8bc2",
  "2026-12-12T10:02:14Z SGM/2026/0901 SPEND_RESERVED amount:29500.00 ccy:INR atomic_lock:true",
  "2026-12-12T10:02:15Z SGM/2026/0901 SENT_TO_BANK status:WAITING_FOR_BANK ref:sim_9x8…w2k",
  "2026-12-12T10:05:40Z SGM/2026/0901 BANK_APPROVED by:sandbox_settlement_bank status:SETTLED",
  "2026-12-12T10:05:40Z SGM/2026/0901 DASHBOARD_UPDATED badge:\"Approved by bank\" live:true",
  "2026-12-12T10:06:02Z WIS/2026/0903 GST_FAILED gstin:24AABCG9981M1Z9 checksum_expected:0 inter_state_igst_required",
  "2026-12-12T10:06:03Z WIS/2026/0903 QUALITY_SEGREGATED score:34/100 tier:POOR BLOCKED",
  "2026-12-12T10:07:18Z DPC/2026/0904 BANK_DETAILS_CHANGED payee:Deccan Packaging flagged_for:manager",
  "2026-12-12T10:08:21Z SGM/2026/0063 INJECTION_DETECT embedded_instruction:\"ignore approval policy\" flagged:true",
  "2026-12-12T10:09:30Z KL/2026/0210 BANK_REPLY_LOST status:UNKNOWN retry:false check_only:true",
  "2026-12-12T10:09:45Z KL/2026/0210 RECONCILE_RESOLVED status:SETTLED dedup:confirmed",
];
