"use client";

import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { ErrorNote, Loading, Section, Status } from "@/components/ui";

type CaseRow = {
  id: string;
  title: string;
  module: string;
  status: string;
  outcome: string | null;
  owner_subject: string | null;
  updated_at: string;
};

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "NEEDS_INFORMATION", label: "Missing Info" },
  { value: "READY_TO_EVALUATE", label: "Ready to Check" },
  { value: "IN_REVIEW", label: "Under Review" },
  { value: "READY_FOR_ACTION", label: "Ready to Pay" },
  { value: "ACTION_PENDING", label: "Paying" },
  { value: "RESOLVED", label: "Done" },
  { value: "CLOSED", label: "Closed" },
];

const MODULE_LABELS: Record<string, string> = {
  invoices: "Invoices",
  reconciliation: "Bank Matching",
};

export default function Queue() {
  const [status, setStatus] = useState("");
  const [module, setModule] = useState("");
  const query = useInfiniteQuery({
    queryKey: ["cases", status, module],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "50" });
      if (status) params.set("status", status);
      if (module) params.set("module", module);
      if (pageParam) params.set("cursor", pageParam);
      return api<{ items: CaseRow[]; next_cursor: string | null }>(`/v1/cases?${params}`);
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Work List</h1>
        <p className="page-description mt-1">
          Every open invoice or bank mismatch waiting for review, fixes, or payment.
        </p>
      </div>

      <Section title="Filter Items" subtitle="Narrow down the list by status or category.">
        <div className="grid gap-3 sm:grid-cols-2 max-w-xl">
          <label className="text-xs font-medium space-y-1">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium space-y-1">
            <span>Category</span>
            <select value={module} onChange={(e) => setModule(e.target.value)}>
              <option value="">All categories</option>
              <option value="invoices">Invoices</option>
              <option value="reconciliation">Bank Matching</option>
            </select>
          </label>
        </div>
      </Section>

      <ErrorNote error={query.error} />

      <Section title={`Items (${rows.length})`} subtitle="Click any item to view full details and available actions.">
        {query.isLoading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Work list items</caption>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Category</th>
                  <th scope="col">Status</th>
                  <th scope="col">Check Result</th>
                  <th scope="col">Assigned To</th>
                  <th scope="col">Last Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/cases/${c.id}`} className="font-medium">
                        {c.title}
                      </Link>
                    </td>
                    <td className="text-sm text-secondary">{MODULE_LABELS[c.module] ?? c.module}</td>
                    <td>
                      <Status value={c.status} />
                    </td>
                    <td>
                      <Status value={c.outcome} />
                    </td>
                    <td className="text-sm text-secondary">{c.owner_subject ?? "\u2014"}</td>
                    <td className="muted text-sm">{new Date(c.updated_at).toLocaleString()}</td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="muted py-6 text-center">
                      No items match these filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            {query.hasNextPage ? (
              <div className="mt-3 flex justify-center">
                <button className="btn" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                  Show more
                </button>
              </div>
            ) : null}
          </div>
        )}
      </Section>
    </div>
  );
}
