"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { BankPaymentBadge, bankChecks, bankPaymentStatus } from "@/components/bank-check";
import { ErrorNote, Loading, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

export default function BankDetailsPage() {
  const overview = useQuery({
    queryKey: ["intake-overview"],
    queryFn: () => api<any>("/v1/intake/overview"),
    refetchInterval: 5000,
  });

  // Payment status of every bill in the main books, so each row can show what the bank did.
  const payments = useQuery({
    queryKey: ["invoices-status", "bank-payments"],
    queryFn: () => api<any>("/v1/invoices/status?include_intake=false"),
    refetchInterval: 3000,
  });

  const items: any[] = useMemo(() => overview.data?.items ?? [], [overview.data]);
  const checks = useMemo(() => bankChecks(items), [items]);
  const paymentByCase = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of payments.data?.items ?? []) if (p.case_id) map.set(p.case_id, p);
    return map;
  }, [payments.data]);
  const paymentOf = (rec: any) => (rec.main_case_id ? paymentByCase.get(rec.main_case_id) : undefined);
  const bankKey = (rec: any) => bankPaymentStatus(paymentOf(rec)?.payment_state).key;
  const changed = items.filter((r) => checks.get(r.id) === "CHANGED").length;
  const withBank = items.filter((r) => checks.get(r.id) !== "MISSING").length;
  const waiting = items.filter((r) => bankKey(r) === "WAITING" || bankKey(r) === "SENDING").length;
  const approved = items.filter((r) => bankKey(r) === "APPROVED").length;

  return (
    <div className="space-y-5">
      <h1 className="page-title">Bank Details</h1>
      <p className="text-sm text-secondary">
        The vendor bank account read from each bill. Only the last 4 digits are shown. If a vendor&rsquo;s
        account changes between bills, it is flagged so you can confirm with the vendor before paying.
        The bank payment column updates live when the bank approves or rejects a payment.
      </p>
      <ErrorNote error={overview.error ?? payments.error} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Bills with bank details" value={withBank} />
        <Stat label="Bank yet to approve" value={waiting} tone={waiting ? "review" : undefined} />
        <Stat label="Approved by bank" value={approved} tone={approved ? "pass" : undefined} />
        <Stat label="Account changed" value={changed} tone={changed ? "block" : undefined} />
      </div>

      <Section title={`Bills (${items.length})`}>
        {overview.isLoading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Bank</th>
                  <th>Account</th>
                  <th>IFSC</th>
                  <th>Bill</th>
                  <th>Amount</th>
                  <th>Bank payment</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((rec) => (
                  <tr key={rec.id}>
                    <td>
                      <div>{rec.vendor_name}</div>
                      <div className="mono text-xs muted">{rec.vendor_gstin ?? "No GST number"}</div>
                    </td>
                    <td>{rec.vendor_bank_name ?? "—"}</td>
                    <td className="mono">{rec.vendor_account_masked ?? "—"}</td>
                    <td className="mono">{rec.vendor_ifsc ?? "—"}</td>
                    <td>{rec.invoice_number ?? rec.external_id}</td>
                    <td className="tabular-nums">
                      {rec.currency} {rec.total ?? "—"}
                    </td>
                    <td>
                      <BankPaymentBadge payment={paymentOf(rec)} />
                    </td>
                    <td>
                      <Status value={rec.status} />
                    </td>
                  </tr>
                ))}
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted py-6 text-center">
                      No bills yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "review" | "block" | "pass" }) {
  return (
    <div className="stat-card">
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value" style={tone ? { color: `var(--${tone})` } : undefined}>
        {value}
      </div>
    </div>
  );
}
