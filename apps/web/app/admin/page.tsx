"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatRoles, hasCap, ROLE_LABELS } from "@/lib/access";
import { useMe } from "@/components/Shell";
import { ErrorNote, Loading, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
const ALL_ROLES = [
  "finance_operator",
  "manager",
  "user",
  "auditor",
  "policy_author",
  "policy_publisher",
  "compliance_reviewer",
  "org_admin",
] as const;

const SERVICE_SCOPE_OPTIONS: readonly { code: string; label: string }[] = [
  { code: "invoice.status.read", label: "Read invoice statuses" },
  { code: "intake.read", label: "Read Incoming Inbox" },
  { code: "intake.manage", label: "Send / sync inbox invoices" },
  { code: "case.read", label: "Read invoice cases" },
  { code: "case.write", label: "Edit invoice cases" },
  { code: "document.upload", label: "Upload files" },
  { code: "evaluation.run", label: "Run checks" },
  { code: "proposal.create", label: "Prepare payments" },
  { code: "intent.create", label: "Send payments" },
  { code: "reconciliation.read", label: "Read bank matches" },
  { code: "reconciliation.import", label: "Upload bank CSVs" },
];

export default function AdminControlsPage() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canHalt = hasCap(caps, "action.halt");
  const canOps = hasCap(caps, "operations.read");
  const canMembers = hasCap(caps, "member.manage");

  // 1. Emergency payment pause
  const [haltReason, setHaltReason] = useState("");
  const controls = useQuery({
    queryKey: ["controls"],
    queryFn: () => api<{ halted: boolean; reason: string | null; changed_by: string | null }>("/v1/actions/controls"),
    enabled: canHalt || canOps,
  });
  const toggleHalt = useMutation({
    mutationFn: (halted: boolean) =>
      api("/v1/actions/emergency-stop", {
        method: "POST",
        json: { halted, reason: haltReason.trim() || (halted ? "Emergency payment pause turned on" : "Payments resumed") },
      }),
    onSuccess: () => {
      setHaltReason("");
      qc.invalidateQueries({ queryKey: ["controls"] });
    },
  });

  // 2. Background tasks
  const [jobState, setJobState] = useState("");
  const jobs = useQuery({
    queryKey: ["ops-jobs", jobState],
    queryFn: () =>
      api<any[]>(`/v1/operations/jobs?limit=100${jobState ? `&state=${encodeURIComponent(jobState)}` : ""}`),
    enabled: canOps,
    refetchInterval: 5000,
  });
  const retryJob = useMutation({
    mutationFn: (jobId: string) => api(`/v1/operations/jobs/${jobId}/retry`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ops-jobs"] }),
  });

  // 3. Team members (Workspace Admin only)
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api<any[]>("/v1/members"),
    enabled: canMembers,
  });
  const [newSubject, setNewSubject] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<string>("user");
  const addMember = useMutation({
    mutationFn: () =>
      api("/v1/members", {
        method: "POST",
        json: { subject: newSubject.trim(), display_name: newName.trim(), roles: [newRole] },
      }),
    onSuccess: () => {
      setNewSubject("");
      setNewName("");
      qc.invalidateQueries({ queryKey: ["members"] });
    },
  });
  const updateMember = useMutation({
    mutationFn: (v: { id: string; roles?: string[]; status?: string; reason: string }) =>
      api(`/v1/members/${v.id}`, {
        method: "PATCH",
        json: {
          ...(v.roles ? { roles: v.roles } : {}),
          ...(v.status ? { status: v.status } : {}),
          reason: v.reason,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["members"] }),
  });

  // 4. App keys / Service accounts (Workspace Admin only)
  const [saName, setSaName] = useState("");
  const [saScopes, setSaScopes] = useState<string[]>(["intake.read", "intake.manage"]);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const createSa = useMutation({
    mutationFn: () =>
      api<{ id: string; scopes: string[]; token: string }>("/v1/service-accounts", {
        method: "POST",
        json: { name: saName.trim(), scopes: saScopes },
      }),
    onSuccess: (res) => {
      setSaName("");
      setCreatedToken(res.token);
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{canMembers ? "Team & Safety" : "Safety & Tasks"}</h1>
        <p className="page-description mt-1">
          {canMembers
            ? "Control the emergency payment pause, manage team members and roles, create app keys, and monitor background tasks."
            : "Pause or resume automatic payments and check background tasks."}
        </p>
      </div>

      {/* Box 1: Emergency Payment Pause */}
      {canHalt ? (
        <Section
          step="Safety"
          title="Emergency Payment Pause"
          subtitle="Use this switch to instantly pause or resume all outgoing automatic payments."
          actions={<Status value={controls.data?.halted ? "BLOCK" : "ACTIVE"} label={controls.data?.halted ? "Paused" : "Running"} />}
        >
          {controls.isLoading ? (
            <Loading />
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-secondary">
                {controls.data?.halted
                  ? "Automatic payments are currently PAUSED."
                  : "Automatic payments are currently ALLOWED."}
                {controls.data?.reason ? ` Note: ${controls.data.reason}.` : ""}
              </p>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  toggleHalt.mutate(!controls.data?.halted);
                }}
              >
                <label className="flex-1 min-w-56 text-xs font-medium space-y-1">
                  <span>Reason (saved in Activity Log)</span>
                  <input
                    required
                    minLength={3}
                    value={haltReason}
                    onChange={(e) => setHaltReason(e.target.value)}
                    placeholder={controls.data?.halted ? "Why it is safe to resume" : "Why payments should pause"}
                  />
                </label>
                <button className="btn btn-primary text-xs" disabled={toggleHalt.isPending}>
                  {controls.data?.halted ? "Resume Payments" : "Pause All Payments"}
                </button>
              </form>
              <ErrorNote error={controls.error ?? toggleHalt.error} />
            </div>
          )}
        </Section>
      ) : null}

      {/* Box 2: Team Members (Workspace Admin only) */}
      {canMembers ? (
        <Section
          step="Team"
          title="Team Members & Roles"
          subtitle="Add people to your company and choose what each person can see and do."
        >
          <form
            className="grid gap-3 sm:grid-cols-4 text-xs pb-3 border-b"
            style={{ borderColor: "var(--border-subtle)" }}
            onSubmit={(e) => {
              e.preventDefault();
              addMember.mutate();
            }}
          >
            <label className="space-y-1 font-medium">
              <span>Email / Login ID</span>
              <input
                required
                minLength={3}
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                placeholder="alex@acme.test"
              />
            </label>
            <label className="space-y-1 font-medium">
              <span>Full Name</span>
              <input
                required
                minLength={1}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Alex Patel"
              />
            </label>
            <label className="space-y-1 font-medium">
              <span>Role</span>
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r] ?? r}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <button className="btn btn-primary w-full text-xs" disabled={addMember.isPending}>
                {addMember.isPending ? "Adding\u2026" : "Add Person"}
              </button>
            </div>
          </form>

          <ErrorNote error={members.error ?? addMember.error ?? updateMember.error} />

          {members.isLoading ? (
            <Loading />
          ) : (
            <div className="table-wrap">
              <table className="text-sm">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(members.data ?? []).map((m) => {
                    const isSelf = m.identity_subject === me.data?.subject;
                    return (
                      <tr key={m.id}>
                        <td>
                          <div className="font-medium">{m.display_name}</div>
                          <div className="text-xs muted">{m.identity_subject}</div>
                        </td>
                        <td>{formatRoles(m.roles)}</td>
                        <td>
                          <Status value={m.status} />
                        </td>
                        <td>
                          {isSelf ? (
                            <span className="muted text-xs">You (cannot edit own role)</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                className="btn btn-secondary text-xs"
                                disabled={updateMember.isPending}
                                onClick={() => {
                                  const nextRole = window.prompt(
                                    `Enter new role code (${ALL_ROLES.join(", ")})`,
                                    m.roles[0] ?? "user",
                                  );
                                  if (!nextRole) return;
                                  const reason = window.prompt("Reason for role change", "Updated role");
                                  if (!reason) return;
                                  updateMember.mutate({ id: m.id, roles: [nextRole.trim()], reason });
                                }}
                              >
                                Change Role
                              </button>
                              <button
                                className="btn text-xs"
                                disabled={updateMember.isPending}
                                onClick={() => {
                                  const nextStatus = m.status === "ACTIVE" ? "REVOKED" : "ACTIVE";
                                  const reason = window.prompt(
                                    nextStatus === "REVOKED" ? "Why remove access?" : "Why restore access?",
                                    nextStatus === "REVOKED" ? "Left team" : "Access restored",
                                  );
                                  if (reason) updateMember.mutate({ id: m.id, status: nextStatus, reason });
                                }}
                              >
                                {m.status === "ACTIVE" ? "Remove Access" : "Restore Access"}
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      ) : null}

      {/* Box 3: App Keys (Workspace Admin only) */}
      {canMembers ? (
        <Section
          step="Integrations"
          title="Automated App Keys"
          subtitle="Create limited API keys for scripts or external tools that send invoices automatically."
        >
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              createSa.mutate();
            }}
          >
            <label className="block max-w-sm space-y-1 font-medium">
              <span>Key Name</span>
              <input
                required
                value={saName}
                onChange={(e) => setSaName(e.target.value)}
                placeholder="e.g. Billing ERP Connector"
              />
            </label>
            <div className="space-y-1.5">
              <div className="font-semibold muted">What this key is allowed to do</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {SERVICE_SCOPE_OPTIONS.map((sc) => (
                  <label
                    key={sc.code}
                    className="inline-flex items-center gap-2 rounded border px-2.5 py-1.5"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <input
                      type="checkbox"
                      checked={saScopes.includes(sc.code)}
                      onChange={(e) =>
                        setSaScopes(e.target.checked ? [...saScopes, sc.code] : saScopes.filter((x) => x !== sc.code))
                      }
                      style={{ width: "auto" }}
                    />
                    <span>{sc.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <button className="btn btn-primary text-xs" disabled={createSa.isPending || saScopes.length === 0}>
              {createSa.isPending ? "Creating\u2026" : "Create App Key"}
            </button>
          </form>
          {createdToken ? (
            <div className="notice-banner notice-banner--warning mt-3">
              <strong>Copy this key now (it will not be shown again):</strong>{" "}
              <span className="mono break-all">{createdToken}</span>
            </div>
          ) : null}
          <ErrorNote error={createSa.error} />
        </Section>
      ) : null}

      {/* Box 4: Background Tasks */}
      {canOps ? (
        <Section
          step="Tasks"
          title="Background Tasks"
          subtitle="Automatic checks, PDF reading, and export jobs running behind the scenes."
          actions={
            <select
              aria-label="Filter tasks by status"
              className="text-xs"
              style={{ width: "auto" }}
              value={jobState}
              onChange={(e) => setJobState(e.target.value)}
            >
              <option value="">All tasks</option>
              <option value="READY">Queued</option>
              <option value="RUNNING">Running</option>
              <option value="SUCCEEDED">Done</option>
              <option value="DEAD">Failed</option>
            </select>
          }
        >
          <ErrorNote error={jobs.error ?? retryJob.error} />
          {jobs.isLoading ? (
            <Loading />
          ) : (
            <div className="table-wrap">
              <table className="text-xs">
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Status</th>
                    <th>Tries</th>
                    <th>Error Note</th>
                    <th>Started</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(jobs.data ?? []).slice(0, 40).map((j) => (
                    <tr key={j.id}>
                      <td className="font-medium capitalize">{j.job_type.replaceAll(".", " · ").replaceAll("_", " ")}</td>
                      <td>
                        <Status value={j.state} />
                      </td>
                      <td className="tabular-nums">
                        {j.attempts}/{j.max_attempts}
                      </td>
                      <td className="text-secondary">{j.last_error_message ?? "\u2014"}</td>
                      <td className="muted whitespace-nowrap">{new Date(j.created_at).toLocaleString()}</td>
                      <td>
                        {j.state === "DEAD" ? (
                          <button
                            className="btn btn-secondary text-xs"
                            disabled={retryJob.isPending}
                            onClick={() => retryJob.mutate(j.id)}
                          >
                            Try Again
                          </button>
                        ) : (
                          <span className="muted">&mdash;</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(jobs.data ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted py-4 text-center">
                        No background tasks match this filter.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      ) : null}
    </div>
  );
}
