"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, idempotencyKey, uploadFile } from "@/lib/api";
import { ErrorNote, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Vendor = { id: string; name: string; tax_id: string | null; beneficiary: { verification_status: string; account_masked: string } | null };
type Line = { description: string; hsn_sac: string; quantity: string; unit_price: string; tax_rate: string };

export default function NewInvoice() {
  const router = useRouter();
  const vendors = useQuery({ queryKey: ["vendors"], queryFn: () => api<Vendor[]>("/v1/vendors") });
  const [vendorId, setVendorId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [autoEvaluate, setAutoEvaluate] = useState(true);
  const [fields, setFields] = useState<Record<string, string>>({ currency: "INR" });
  const [lines, setLines] = useState<Line[]>([
    { description: "", hsn_sac: "", quantity: "1", unit_price: "", tax_rate: "0.18" },
  ]);
  const [key] = useState(() => idempotencyKey("invoice"));
  const [preview, setPreview] = useState<any>(null);

  const selectedVendor = vendors.data?.find((v) => v.id === vendorId);

  const previewMut = useMutation({
    mutationFn: () => {
      const filled = Object.fromEntries(Object.entries(fields).filter(([, v]) => v));
      if (!filled.supplier_gstin && selectedVendor?.tax_id) {
        filled.supplier_gstin = selectedVendor.tax_id;
      }
      return api<any>("/v1/invoices/assess-preview", {
        method: "POST",
        json: {
          fields: filled,
          lines: lines
            .filter((l) => l.quantity && l.unit_price)
            .map((l) => ({ ...l, hsn_sac: l.hsn_sac || null })),
          has_document: !!file,
          beneficiary_verified: selectedVendor?.beneficiary?.verification_status === "VERIFIED",
        },
      });
    },
    onSuccess: (res) => setPreview(res),
  });

  const create = useMutation({
    mutationFn: async () => {
      let documentId: string | null = null;
      if (file) {
        const doc = await uploadFile(file);
        if (doc.status !== "CLEAN") throw new Error(`Upload rejected: ${doc.rejection_reason}`);
        documentId = doc.id;
      }
      const filled = Object.fromEntries(Object.entries(fields).filter(([, v]) => v));
      return api<{ case_id: string }>("/v1/invoices", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        json: {
          vendor_id: vendorId,
          document_version_id: documentId,
          extract: !!documentId && !filled.total,
          auto_evaluate: autoEvaluate,
          fields: filled,
          lines: lines
            .filter((l) => l.quantity && l.unit_price)
            .map((l) => ({ ...l, hsn_sac: l.hsn_sac || null })),
        },
      });
    },
    onSuccess: (r) => router.push(`/cases/${r.case_id}`),
  });

  const field = (name: string, label: string, placeholder = "") => (
    <label className="text-sm">
      {label}
      <input
        value={fields[name] ?? ""}
        placeholder={placeholder}
        onChange={(e) => setFields({ ...fields, [name]: e.target.value })}
      />
    </label>
  );

  return (
    <div className="space-y-4">
      <h1 className="page-title">New invoice</h1>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Section title="Vendor and source">
          <label className="block text-sm">
            Vendor
            <select
              required
              value={vendorId}
              onChange={(e) => {
                const vid = e.target.value;
                setVendorId(vid);
                const v = vendors.data?.find((x) => x.id === vid);
                if (v?.tax_id) setFields((prev) => ({ ...prev, supplier_gstin: v.tax_id! }));
              }}
            >
              <option value="">Choose&hellip;</option>
              {(vendors.data ?? []).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} {v.tax_id ? `· GSTIN ${v.tax_id}` : ""} {v.beneficiary ? `· ${v.beneficiary.account_masked}` : "· no payee"}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Invoice document (PDF / text)
            <input type="file" accept="application/pdf,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={autoEvaluate}
              onChange={(e) => setAutoEvaluate(e.target.checked)}
              style={{ width: "auto" }}
            />
            Run automated Quality, GST &amp; Policy verification + auto-authorization immediately
          </label>
          {selectedVendor ? (
            <p className="text-sm">
              Payee status:{" "}
              <Status value={selectedVendor.beneficiary?.verification_status ?? "UNVERIFIED"} />
            </p>
          ) : null}
        </Section>

        <Section title="Invoice, GST &amp; Taxation Fields">
          <div className="grid gap-3 sm:grid-cols-3">
            {field("invoice_number", "Invoice number", "INV-2026-101")}
            {field("invoice_date", "Invoice date", "YYYY-MM-DD")}
            {field("due_date", "Due date", "YYYY-MM-DD")}
            {field("currency", "Currency", "INR")}
            {field("po_number", "PO number", "PO-2026-101")}
            {field("supplier_gstin", "Supplier GSTIN (15 chars)", "27AABCS1429B1ZU")}
            {field("buyer_gstin", "Buyer GSTIN", "27AAACA1234E1ZC")}
            {field("place_of_supply", "Place of Supply", "27-Maharashtra")}
            {field("subtotal", "Taxable Subtotal", "5000.00")}
            {field("cgst", "CGST (intra-state)", "450.00")}
            {field("sgst", "SGST (intra-state)", "450.00")}
            {field("igst", "IGST (inter-state)", "0.00")}
            {field("tax", "Total Tax", "900.00")}
            {field("total", "Grand Total", "5900.00")}
          </div>

          <div className="space-y-2 pt-2">
            <div className="text-sm font-medium">Line items (include specific descriptions &amp; HSN/SAC for Tier A quality)</div>
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-5">
                {(["description", "hsn_sac", "quantity", "unit_price", "tax_rate"] as const).map((k) => (
                  <input
                    key={k}
                    aria-label={`Line ${i + 1} ${k}`}
                    placeholder={
                      k === "tax_rate"
                        ? "0.18"
                        : k === "hsn_sac"
                        ? "HSN/SAC (e.g. 7308)"
                        : k.replace("_", " ")
                    }
                    value={l[k]}
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
                  />
                ))}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn text-sm"
                onClick={() => setLines([...lines, { description: "", hsn_sac: "", quantity: "1", unit_price: "", tax_rate: "0.18" }])}
              >
                Add line
              </button>
              <button
                type="button"
                className="btn btn-secondary text-sm"
                onClick={() => previewMut.mutate()}
                disabled={previewMut.isPending}
              >
                {previewMut.isPending ? "Scoring\u2026" : "Preview Quality Score & GST Check"}
              </button>
            </div>
          </div>
        </Section>

        {preview ? (
          <Section
            title="Live Quality &amp; GST Pre-Check"
            actions={
              <div className="flex gap-2">
                <QualityBadge score={preview.quality.score} tier={preview.quality.tier} />
                <Status value={preview.gst.status} />
              </div>
            }
          >
            <p className="text-xs muted">{preview.quality.summary}</p>
            <div className="grid gap-3 lg:grid-cols-2 text-xs">
              <div>
                <div className="font-semibold uppercase muted mb-1">Missing / Deficient ({preview.quality.missing_count})</div>
                <ul className="space-y-1">
                  {preview.quality.missing_details.map((m: any, i: number) => (
                    <li key={i}>
                      <span className="mono font-semibold">{m.field}</span> (-{m.points_lost} pts): {m.message}
                    </li>
                  ))}
                  {preview.quality.missing_count === 0 ? <li style={{ color: "var(--pass)" }}>Complete!</li> : null}
                </ul>
              </div>
              <div>
                <div className="font-semibold uppercase muted mb-1">GST &amp; Tax Checks</div>
                <ul className="space-y-1">
                  {preview.gst.checks.map((c: any, i: number) => (
                    <li key={i}>
                      <Status value={c.status} /> <strong>{c.label}:</strong> {c.detail}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Section>
        ) : null}

        <ErrorNote error={create.error ?? previewMut.error} />
        <button className="btn btn-primary" disabled={!vendorId || create.isPending}>
          {create.isPending ? "Submitting\u2026" : "Submit invoice for automated verification"}
        </button>
      </form>
    </div>
  );
}
