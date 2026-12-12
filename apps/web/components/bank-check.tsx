/* eslint-disable @typescript-eslint/no-explicit-any */

export type BankCheck = "MISSING" | "FIRST" | "SAME" | "CHANGED";

function vendorKey(rec: any): string {
  const name = (rec.vendor_name ?? "").toString().trim().toLowerCase().replace(/\s+/g, " ");
  const gstin = (rec.vendor_gstin ?? "").toString().trim().toUpperCase();
  return name || gstin ? `${name}|${gstin}` : String(rec.id);
}

/**
 * Compares each bill's bank account with the first bill seen from the same vendor
 * (same name and GST number). A changed account is a common sign of invoice fraud.
 */
export function bankChecks(records: readonly any[]): Map<string, BankCheck> {
  const firstRef = new Map<string, string>();
  const ordered = [...records].sort((a, b) => String(a.collected_at).localeCompare(String(b.collected_at)));
  const result = new Map<string, BankCheck>();
  for (const rec of ordered) {
    const ref: string | null = rec.vendor_account_ref ?? null;
    if (!ref) {
      result.set(rec.id, "MISSING");
      continue;
    }
    const key = vendorKey(rec);
    const first = firstRef.get(key);
    if (!first) {
      firstRef.set(key, ref);
      result.set(rec.id, "FIRST");
    } else {
      result.set(rec.id, first === ref ? "SAME" : "CHANGED");
    }
  }
  return result;
}

const LABELS: Record<BankCheck, { label: string; tone: string }> = {
  MISSING: { label: "No bank details", tone: "status-review" },
  FIRST: { label: "First bill", tone: "status-neutral" },
  SAME: { label: "Same as before", tone: "status-pass" },
  CHANGED: { label: "Changed — verify", tone: "status-block" },
};

export function BankCheckBadge({ check }: { check: BankCheck | undefined }) {
  if (!check) return null;
  const { label, tone } = LABELS[check];
  return <span className={`status-badge ${tone}`}>{label}</span>;
}

export function BankLine({ rec }: { rec: any }) {
  if (!rec.vendor_account_masked && !rec.vendor_ifsc) return <span className="muted text-xs">Not on bill</span>;
  return (
    <div className="text-xs">
      <div>{rec.vendor_bank_name ?? "Bank"}</div>
      <div className="mono muted">
        {rec.vendor_account_masked ?? "No account"} · {rec.vendor_ifsc ?? "No IFSC"}
      </div>
    </div>
  );
}

/** What the bank has done with a bill's payment, from the payment state FinGuard tracks. */
export function bankPaymentStatus(paymentState: string | null | undefined): {
  key: "NOT_SENT" | "SENDING" | "WAITING" | "APPROVED" | "REJECTED";
  label: string;
  tone: string;
} {
  switch (paymentState) {
    case "SETTLED":
      return { key: "APPROVED", label: "Approved by bank", tone: "status-pass" };
    case "FAILED":
      return { key: "REJECTED", label: "Rejected by bank", tone: "status-block" };
    case "REVERSED":
      return { key: "REJECTED", label: "Reversed by bank", tone: "status-block" };
    case "ACCEPTED":
    case "UNKNOWN":
      return { key: "WAITING", label: "Yet to approve", tone: "status-review" };
    case "CREATED":
    case "RESERVED":
    case "SUBMITTING":
      return { key: "SENDING", label: "Sending to bank", tone: "status-review" };
    default:
      return { key: "NOT_SENT", label: "Not sent yet", tone: "status-neutral" };
  }
}

export function BankPaymentBadge({ payment }: { payment?: { payment_state?: string | null; provider_reference?: string | null } }) {
  const { label, tone } = bankPaymentStatus(payment?.payment_state);
  return (
    <div className="space-y-0.5">
      <span className={`status-badge ${tone}`}>{label}</span>
      {payment?.provider_reference ? <div className="mono muted text-xs">{payment.provider_reference}</div> : null}
    </div>
  );
}
