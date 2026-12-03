"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, idempotencyKey, uploadFile } from "@/lib/api";
import { ErrorNote, FieldGroup, QualityBadge, Section, Status } from "@/components/ui";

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
        if (doc.status !== "CLEAN") throw new Error(`File blocked by safety scan: ${doc.rejection_reason}`);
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
    <label className="text-xs font-medium space-y-1">
      <span>{label}</span>
      <input
        value={fields[name] ?? ""}
        placeholder={placeholder}
        onChange={(e) => setFields({ ...fields, [name]: e.target.value })}
      />
    </label>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Add Invoice</h1>
        <p className="page-description mt-1">
          Upload a PDF bill (we can read it automatically) or type the details below to check quality, verify tax, and submit.
        </p>
      </div>

      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Section
          step="Step 1"
          title="Seller & Invoice File"
          subtitle="Pick who sent the bill and attach the PDF or text file."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-medium space-y-1">
              <span>Seller (required)</span>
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
                <option value="">Select a seller&hellip;</option>
                {(vendors.data ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} {v.beneficiary ? `(${v.beneficiary.account_masked})` : "(no bank account)"}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium space-y-1">
              <span>Attach Invoice File (PDF or text)</span>
              <input type="file" accept="application/pdf,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <span className="block muted">Tip: Leave &ldquo;Final Total&rdquo; blank to auto-read fields from the PDF.</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={autoEvaluate}
                onChange={(e) => setAutoEvaluate(e.target.checked)}
                style={{ width: "auto" }}
              />
              Run quality, tax, and rule checks automatically after saving
            </label>
            {selectedVendor ? (
              <div className="text-xs flex items-center gap-2">
                <span className="muted">Bank account status:</span>
                <Status value={selectedVendor.beneficiary?.verification_status ?? "UNVERIFIED"} />
              </div>
            ) : null}
          </div>
        </Section>

        <Section
          step="Step 2"
          title="Invoice Details & Tax"
          subtitle="Fill in the details (or leave Final Total empty when uploading a PDF for auto-reading)."
        >
          <FieldGroup title="Basic Info" hint="Bill number, dates, and order reference">
            <div className="grid gap-3 sm:grid-cols-3">
              {field("invoice_number", "Invoice Number", "INV-2026-101")}
              {field("invoice_date", "Invoice Date", "YYYY-MM-DD")}
              {field("due_date", "Payment Due Date", "YYYY-MM-DD")}
              {field("po_number", "Purchase Order (PO)", "PO-2026-101")}
              {field("currency", "Currency", "INR")}
            </div>
          </FieldGroup>

          <FieldGroup title="Tax & GST Info" hint="Seller & buyer GST numbers and state">
            <div className="grid gap-3 sm:grid-cols-3">
              {field("supplier_gstin", "Seller GST Number (15 chars)", "27AABCS1429B1ZU")}
              {field("buyer_gstin", "Your GST Number (15 chars)", "27AAACA1234E1ZC")}
              {field("place_of_supply", "State / Place of Supply", "27-Maharashtra")}
            </div>
          </FieldGroup>

          <FieldGroup title="Amounts" hint="Before tax, tax split, and final total">
            <div className="grid gap-3 sm:grid-cols-3">
              {field("subtotal", "Amount Before Tax", "5000.00")}
              {field("cgst", "CGST (same state)", "450.00")}
              {field("sgst", "SGST (same state)", "450.00")}
              {field("igst", "IGST (other state)", "0.00")}
              {field("tax", "Total Tax", "900.00")}
              {field("total", "Final Total", "5900.00")}
            </div>
          </FieldGroup>
        </Section>

        <Section
          step="Step 3"
          title="Line Items & Quick Check"
          subtitle="List each product or service on the bill. You can test the score and tax math before submitting."
        >
          <div className="space-y-2">
            <div className="hidden sm:grid sm:grid-cols-5 gap-2 text-xs muted font-medium">
              <span>Item Description</span>
              <span>HSN / SAC Code</span>
              <span>Quantity</span>
              <span>Unit Price</span>
              <span>Tax Rate (0.18 = 18%)</span>
            </div>
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-5">
                {(["description", "hsn_sac", "quantity", "unit_price", "tax_rate"] as const).map((k) => (
                  <input
                    key={k}
                    aria-label={`Item ${i + 1} ${k}`}
                    placeholder={
                      k === "description"
                        ? "e.g. Steel bolts"
                        : k === "hsn_sac"
                        ? "e.g. 7308"
                        : k === "quantity"
                        ? "Qty"
                        : k === "unit_price"
                        ? "Price"
                        : "0.18"
                    }
                    value={l[k]}
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
                  />
                ))}
              </div>
            ))}
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                className="btn text-xs"
                onClick={() => setLines([...lines, { description: "", hsn_sac: "", quantity: "1", unit_price: "", tax_rate: "0.18" }])}
              >
                + Add another item
              </button>
              <button
                type="button"
                className="btn btn-secondary text-xs"
                onClick={() => previewMut.mutate()}
                disabled={previewMut.isPending}
              >
                {previewMut.isPending ? "Checking\u2026" : "Test Score & Tax Before Saving"}
              </button>
            </div>
          </div>

          {preview ? (
            <div className="field-group mt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="field-group-title">Quick Check Result</span>
                <div className="flex gap-2">
                  <QualityBadge score={preview.quality.score} tier={preview.quality.tier} />
                  <Status value={preview.gst.status} />
                </div>
              </div>
              <div className="grid gap-4 lg:grid-cols-2 text-xs">
                <div>
                  <div className="font-semibold muted mb-1">Missing Info ({preview.quality.missing_count})</div>
                  <ul className="space-y-1">
                    {preview.quality.missing_details.map((m: any, i: number) => (
                      <li key={i}>
                        <strong>{m.field.replaceAll("_", " ")}</strong> (-{m.points_lost} pts): {m.message}
                      </li>
                    ))}
                    {preview.quality.missing_count === 0 ? (
                      <li style={{ color: "var(--pass)" }}>Everything looks complete.</li>
                    ) : null}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold muted mb-1">Tax Checks</div>
                  <ul className="space-y-1">
                    {preview.gst.checks.map((c: any, i: number) => (
                      <li key={i}>
                        <Status value={c.status} /> <strong>{c.label}:</strong> {c.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ) : null}
        </Section>

        <ErrorNote error={create.error ?? previewMut.error} />

        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={!vendorId || create.isPending}>
            {create.isPending ? "Saving\u2026" : "Save & Check Invoice"}
          </button>
        </div>
      </form>
    </div>
  );
}
