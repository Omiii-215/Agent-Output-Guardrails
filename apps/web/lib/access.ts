/**
 * Centralized role & capability access control and structured feature catalog.
 *
 * Mirrors backend/identity/roles.py so every role only sees and accesses the
 * sidebar groups, pages, feature cards, and actions allowed for their role.
 */

export type Capability =
  | "invoice.status.read"
  | "case.read"
  | "case.write"
  | "document.upload"
  | "evaluation.run"
  | "finding.resolve"
  | "vendor.write"
  | "beneficiary.verify"
  | "proposal.create"
  | "intent.create"
  | "action.halt"
  | "reconciliation.read"
  | "reconciliation.import"
  | "reconciliation.match_approve"
  | "intake.read"
  | "intake.manage"
  | "intake.allow"
  | "policy.read"
  | "policy.author"
  | "policy.publish"
  | "audit.read"
  | "audit.export"
  | "member.manage"
  | "operations.read";

export function hasCap(caps: readonly string[] | undefined, cap: Capability): boolean {
  return caps?.includes(cap) ?? false;
}

export function hasAnyCap(caps: readonly string[] | undefined, required: readonly Capability[]): boolean {
  if (!caps) return false;
  return required.some((c) => caps.includes(c));
}

export function hasAllCaps(caps: readonly string[] | undefined, required: readonly Capability[]): boolean {
  if (!caps) return false;
  return required.every((c) => caps.includes(c));
}

export function canCommentOnCase(caps: readonly string[] | undefined): boolean {
  return hasAnyCap(caps, ["case.write", "finding.resolve", "reconciliation.match_approve"]);
}

export function canReadControls(caps: readonly string[] | undefined): boolean {
  return hasAnyCap(caps, ["case.read", "action.halt", "operations.read"]);
}

export const ROLE_LABELS: Record<string, string> = {
  finance_operator: "Finance Operator",
  manager: "Finance Manager",
  policy_author: "Policy Author",
  auditor: "Auditor",
  org_admin: "Admin",
  policy_publisher: "Policy Publisher",
  compliance_reviewer: "Compliance Reviewer",
  user: "Viewer",
};

export function formatRoles(roles: readonly string[] | undefined): string {
  if (!roles?.length) return "Signed in";
  return roles.map((r) => ROLE_LABELS[r] ?? r.replaceAll("_", " ")).join(", ");
}

/** Receives bills (mailbox or upload). Managers may manage sources over the API but approve instead. */
export function canReceiveBills(caps: readonly string[] | undefined): boolean {
  return hasAllCaps(caps, ["intake.manage", "document.upload"]);
}

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  allow: (caps: readonly string[]) => boolean;
  allowedRolesHint: string;
};

/*
 * One page per job:
 *   Finance Operator  Dashboard, Inbox, Bills, Bank Details
 *   Finance Manager   Dashboard, Approvals, Bills, Bank Details, History
 *   Policy Author     Dashboard, Rules
 *   Auditor           Dashboard, Bills, Bank Details, History
 *   Admin             Dashboard, Rules, Settings
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/",
    label: "Dashboard",
    icon: "grid",
    allow: (caps) => hasCap(caps, "invoice.status.read"),
    allowedRolesHint: "Everyone",
  },
  {
    href: "/intake",
    label: "Inbox",
    icon: "database",
    allow: (caps) => canReceiveBills(caps),
    allowedRolesHint: "Finance Operator",
  },
  {
    href: "/approvals",
    label: "Approvals",
    icon: "list",
    allow: (caps) => hasCap(caps, "intake.allow"),
    allowedRolesHint: "Finance Manager",
  },
  {
    href: "/invoices/status",
    label: "Bills",
    icon: "pulse",
    allow: (caps) => hasCap(caps, "intake.read"),
    allowedRolesHint: "Finance Operator, Finance Manager, Auditor",
  },
  {
    href: "/bank-details",
    label: "Bank Details",
    icon: "arrows",
    allow: (caps) => hasCap(caps, "intake.read"),
    allowedRolesHint: "Finance Operator, Finance Manager, Auditor",
  },
  {
    href: "/policies",
    label: "Rules",
    icon: "shield",
    allow: (caps) => hasAnyCap(caps, ["policy.author", "policy.publish"]),
    allowedRolesHint: "Policy Author, Admin",
  },
  {
    href: "/audit",
    label: "History",
    icon: "history",
    allow: (caps) => hasCap(caps, "audit.read"),
    allowedRolesHint: "Finance Manager, Auditor",
  },
  {
    href: "/admin",
    label: "Settings",
    icon: "sliders",
    allow: (caps) => hasCap(caps, "member.manage"),
    allowedRolesHint: "Admin",
  },
];

export function visibleNavItems(caps: readonly string[] | undefined): NavItem[] {
  if (!caps) return [];
  return NAV_ITEMS.filter((item) => item.allow(caps));
}

export function canAccessPath(
  pathname: string,
  caps: readonly string[],
): { allowed: boolean; area?: string; allowedRolesHint?: string } {
  if (pathname === "/login" || pathname === "/how-it-works") {
    return { allowed: true };
  }
  if (pathname.startsWith("/cases/")) {
    return hasCap(caps, "case.read")
      ? { allowed: true }
      : { allowed: false, area: "Bill details", allowedRolesHint: "Finance Operator, Finance Manager, Auditor" };
  }
  const exact = NAV_ITEMS.find((item) => item.href === pathname);
  if (exact) {
    return exact.allow(caps)
      ? { allowed: true }
      : { allowed: false, area: exact.label, allowedRolesHint: exact.allowedRolesHint };
  }
  return { allowed: true };
}
