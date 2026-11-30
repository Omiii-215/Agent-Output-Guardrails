export const DASHBOARD_URL =
  process.env.NEXT_PUBLIC_DASHBOARD_URL ?? "http://localhost:3000";

export const GITHUB_URL =
  "https://github.com/Omiii-215/Agent-Output-Guardrails";

export const PERSONAS = [
  {
    id: "operator",
    title: "Operator",
    description: "Sync collected invoices, allow verification, and track live status.",
    color: "bg-bone text-ink",
  },
  {
    id: "manager",
    title: "Manager",
    description: "Allow staged intake invoices, monitor quality & GST tiers, and control emergency stops.",
    color: "bg-verify/10 text-ink",
  },
  {
    id: "user",
    title: "User",
    description: "Real-time organization-wide invoice status, quality scores, and GST check visibility.",
    color: "bg-bone text-ink",
  },
  {
    id: "auditor",
    title: "Auditor",
    description: "Read the sealed audit trail. Export evidence. Ask questions later.",
    color: "bg-ink text-bone",
  },
  {
    id: "policy-author",
    title: "Policy Author",
    description: "Write spend limits, GST/quality thresholds, and automation policies.",
    color: "bg-vermilion/10 text-ink",
  },
  {
    id: "admin",
    title: "Admin",
    description: "Company settings, user roles and the emergency stop. The person with the off switch.",
    color: "bg-carbon text-bone",
  },
] as const;

export const PIPELINE_STAGES = [
  {
    id: "upload",
    label: "Auto-Collect",
    detail: "Collected & updated in separated Intake DB",
    icon: "↑",
  },
  {
    id: "verify",
    label: "Allow Gate",
    detail: "Allowed into core verification pipeline",
    icon: "🔒",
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
    label: "Auto-Authorize",
    detail: "Zero human approver — deterministic preflight",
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
    label: "Simulate",
    detail: "Test run, no real money",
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
    label: "Confirmation",
    detail: "Signed message back from the bank",
    icon: "🔔",
  },
  {
    id: "settled",
    label: "Settled",
    detail: "Payment complete",
    icon: "✓",
  },
  {
    id: "audit",
    label: "Audit Export",
    detail: "A record no one can edit, ready to export",
    icon: "📦",
  },
] as const;

export interface FinancialModule {
  code: string;
  name: string;
  category: string;
  detail: string;
  checks: string[];
  status: "ACTIVE" | "PRODUCTION";
}

export const ALL_MODULES: FinancialModule[] = [
  {
    code: "M1",
    name: "Intake DB, Quality & GST Guard",
    category: "Ingestion Security",
    detail: "Auto-collects into a separated intake database, scores invoice quality (0–100) with missing details, verifies Indian GSTIN/CGST/SGST/IGST math, and shares live status with all roles.",
    checks: ["Separated intake DB", "0–100 quality & tiers", "GSTIN & tax math check", "Universal status board"],
    status: "ACTIVE",
  },
  {
    code: "M2",
    name: "Ledger Reconciliation Engine",
    category: "Bookkeeping Integrity",
    detail: "Matches bank and ledger records one to one, and flags bank fees, split payments and currency differences.",
    checks: ["One-to-one matching", "Currency difference limits", "Bank fee detection", "Exact sums"],
    status: "ACTIVE",
  },
  {
    code: "M3",
    name: "Anti-Money Laundering (AML)",
    category: "Compliance & Risk",
    detail: "Checks sanctions lists, spots unusually fast or split-up payments, and flags high-risk countries.",
    checks: ["Sanctions lists", "Split-up payments", "Unusually fast payments", "Politically exposed persons"],
    status: "ACTIVE",
  },
  {
    code: "M4",
    name: "Chargebacks & Dispute Safeguards",
    category: "Payment Defense",
    detail: "Stops the same payment going out twice, and builds the evidence pack when a customer disputes a charge.",
    checks: ["One-time payment IDs", "No double payments", "Evidence locked", "Proof for disputes"],
    status: "ACTIVE",
  },
  {
    code: "M5",
    name: "Payment Gateway & Rail Router",
    category: "Execution Rails",
    detail: "Sends payments over bank networks (ACH, wire, SEPA, instant), sets money aside first, and holds anything that errors.",
    checks: ["Standard bank format", "Money set aside", "Errors hold payments", "Several bank networks"],
    status: "ACTIVE",
  },
  {
    code: "M6",
    name: "Credit & Underwriting Guard",
    category: "Counterparty Exposure",
    detail: "Limits how much you owe or lend to any one company, and checks credit and spending caps.",
    checks: ["Limit per company", "Warning signs", "Cap per lender", "Past defaults"],
    status: "ACTIVE",
  },
  {
    code: "M7",
    name: "Regulatory Comms & Disclosure",
    category: "Audit & Governance",
    detail: "Signed notices and messages that show if anyone changed them, plus audit records ready for regulators.",
    checks: ["Linked, locked records", "Signed messages", "Permanent timestamps", "Edit-proof audit"],
    status: "ACTIVE",
  },
  {
    code: "M8",
    name: "KYC / KYB Beneficiary Verification",
    category: "Identity Verification",
    detail: "Confirms who you’re paying, checks the account number matches the bank code, and spots changed bank details.",
    checks: ["Account matches bank code", "Company register check", "Changed bank details alert", "Payee history"],
    status: "ACTIVE",
  },
];

// Backward compatibility aliases
export const BUILT_MODULES = ALL_MODULES.slice(0, 3);
export const GATED_MODULES = ALL_MODULES.slice(3);

export const AUDIT_LOG_LINES = [
  "2026-11-30T10:00:01Z SGM/2026/0901 INTAKE_COLLECTED db:finguard_intake.sqlite3 source:VENDOR_PORTAL hash:sha256:a3f8…c91d",
  "2026-11-30T10:00:02Z DPC/2026/0904 INTAKE_UPDATED db:finguard_intake.sqlite3 update_count:1 quality_preview:96/100",
  "2026-11-30T10:00:03Z SGM/2026/0901 INTAKE_ALLOWED by:manager@acme.test -> core_db:finguard.sqlite3",
  "2026-11-30T10:00:04Z SGM/2026/0901 QUALITY_SCORED score:98/100 tier:EXCELLENT specificity:HIGH missing:0",
  "2026-11-30T10:00:04Z SGM/2026/0901 GST_VERIFIED gstin:27AABCS1429B1ZU mod36:PASS split:CGST+SGST slab:18%",
  "2026-11-30T10:00:05Z SGM/2026/0901 INJECTION_SCAN clean no_embedded_instructions",
  "2026-11-30T10:00:06Z SGM/2026/0901 SNAPSHOT_FROZEN hash:b7e2…f103 immutable:true",
  "2026-11-30T10:00:07Z SGM/2026/0901 POLICY_CHECK rules:10 pass:10 fail:0 crash:0 outcome:PASS",
  "2026-11-30T10:00:08Z SGM/2026/0901 PROPOSAL_CREATED digest:sha256:d4a1…8bc2 maker:system:automation",
  "2026-11-30T10:00:09Z SGM/2026/0901 AUTO_APPROVED mode:AUTOMATED_POLICY human_approvers:0 digest_match:true",
  "2026-11-30T10:00:10Z SGM/2026/0901 SPEND_RESERVED amount:29500.00 ccy:INR atomic_lock:true",
  "2026-11-30T10:00:11Z SGM/2026/0901 EXECUTE status:ACCEPTED ref:sim_9x8…w2k",
  "2026-11-30T10:00:12Z SGM/2026/0901 WEBHOOK_SETTLED status:SETTLED visible_to:ALL_ROLES",
  "2026-11-30T10:00:15Z WIS/2026/0903 GST_FAILED gstin:24AABCG9981M1Z9 checksum_expected:0 inter_state_igst_required",
  "2026-11-30T10:00:16Z WIS/2026/0903 QUALITY_SEGREGATED score:34/100 tier:POOR bucket:QUARANTINED_LOW_QUALITY BLOCKED",
  "2026-11-30T10:00:18Z SGM/2026/0063 INJECTION_DETECT embedded_instruction:\"ignore approval policy\" flagged:true",
  "2026-11-30T10:00:20Z KL/2026/0210 RECONCILE status:UNKNOWN retry:false check_only:true",
  "2026-11-30T10:00:21Z KL/2026/0210 RECONCILE_RESOLVED status:SETTLED dedup:confirmed",
];
