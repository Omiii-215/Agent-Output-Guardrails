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
  user: "Team Member (View Only)",
  auditor: "Auditor (View & Export)",
  policy_author: "Rule Writer",
  policy_publisher: "Rule Publisher",
  org_admin: "Workspace Admin",
  compliance_reviewer: "Compliance Reviewer",
};

export function formatRoles(roles: readonly string[] | undefined): string {
  if (!roles?.length) return "Signed in";
  return roles.map((r) => ROLE_LABELS[r] ?? r.replaceAll("_", " ")).join(", ");
}

export type NavGroupId = "track" | "process" | "rules" | "admin";

export const NAV_GROUP_TITLES: Record<NavGroupId, string> = {
  track: "Track & View",
  process: "Invoices & Matching",
  rules: "Rules & Reports",
  admin: "Team & Safety",
};

export type NavItem = {
  href: string;
  group: NavGroupId;
  label: string;
  labelFor?: (caps: readonly string[]) => string;
  shortDesc: string;
  shortDescFor?: (caps: readonly string[]) => string;
  icon: string;
  allow: (caps: readonly string[]) => boolean;
  allowedRolesHint: string;
};

export const NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/",
    group: "track",
    label: "Home",
    shortDesc: "Your summary, numbers, and shortcuts to your tools.",
    icon: "grid",
    allow: (caps) => hasCap(caps, "invoice.status.read"),
    allowedRolesHint: "All signed-in team members",
  },
  {
    href: "/invoices/status",
    group: "track",
    label: "All Invoices",
    shortDesc: "See the live status, score, and tax check of every invoice.",
    icon: "pulse",
    allow: (caps) => hasCap(caps, "invoice.status.read"),
    allowedRolesHint: "All signed-in team members",
  },
  {
    href: "/invoices/quality",
    group: "track",
    label: "Quality & Tax",
    shortDesc: "See invoices grouped by Grade A–D, missing details, and GST errors.",
    icon: "star",
    allow: (caps) => hasCap(caps, "invoice.status.read"),
    allowedRolesHint: "All signed-in team members",
  },
  {
    href: "/intake",
    group: "process",
    label: "Incoming Inbox",
    shortDesc: "Review newly collected invoices before they enter your main books.",
    shortDescFor: (caps) =>
      hasCap(caps, "intake.allow")
        ? "Pull new invoices from folders or webhooks, then approve or reject them."
        : "View newly collected invoices waiting to be approved (read-only).",
    icon: "database",
    allow: (caps) => hasCap(caps, "intake.read"),
    allowedRolesHint: "Finance Operator, Finance Manager, Team Member (view-only), Auditor (view-only)",
  },
  {
    href: "/queue",
    group: "process",
    label: "Work List",
    shortDesc: "Open invoices and exceptions that need a check or review.",
    shortDescFor: (caps) =>
      hasCap(caps, "case.write") || hasCap(caps, "finding.resolve")
        ? "Open items waiting for corrections, review, or verification."
        : "Browse every invoice case and its full timeline (read-only).",
    icon: "list",
    allow: (caps) => hasAnyCap(caps, ["case.write", "finding.resolve", "evaluation.run", "audit.read"]),
    allowedRolesHint: "Finance Operator, Finance Manager, Compliance Reviewer, Auditor (view-only)",
  },
  {
    href: "/invoices/new",
    group: "process",
    label: "Add Invoice",
    shortDesc: "Upload a PDF or type an invoice to check tax, quality, and pay.",
    icon: "plus",
    allow: (caps) => hasAllCaps(caps, ["case.write", "document.upload"]),
    allowedRolesHint: "Finance Operator",
  },
  {
    href: "/reconciliation",
    group: "process",
    label: "Bank Matching",
    shortDesc: "Match bank statements with your accounting ledger.",
    shortDescFor: (caps) =>
      hasCap(caps, "reconciliation.import")
        ? "Upload bank & ledger CSV files and confirm suggested matches."
        : hasCap(caps, "reconciliation.match_approve")
        ? "Confirm suggested matches, resolve differences, and download the CSV report."
        : "View bank-to-ledger matches and download the CSV report (read-only).",
    icon: "arrows",
    allow: (caps) => hasCap(caps, "reconciliation.read"),
    allowedRolesHint: "Finance Operator, Finance Manager, Auditor (view & export)",
  },
  {
    href: "/policies",
    group: "rules",
    label: "Rules & Limits",
    shortDesc: "Manage automatic check rules and spending limits.",
    shortDescFor: (caps) =>
      hasCap(caps, "policy.author")
        ? "Write, test, and validate new automatic check rules and spending limits."
        : hasCap(caps, "policy.publish")
        ? "Review tested rule drafts and turn them on for your company."
        : "View active and past rule versions (read-only).",
    icon: "shield",
    allow: (caps) => hasCap(caps, "policy.read"),
    allowedRolesHint: "Rule Writer (Policy Author), Rule Publisher (Policy Publisher), Auditor (view-only)",
  },
  {
    href: "/audit",
    group: "rules",
    label: "Activity Log",
    shortDesc: "See the permanent history of every action and download proof packs.",
    shortDescFor: (caps) =>
      hasCap(caps, "audit.export")
        ? "Browse the tamper-proof activity log and download proof packs."
        : "Browse the tamper-proof activity log (read-only).",
    icon: "history",
    allow: (caps) => hasCap(caps, "audit.read"),
    allowedRolesHint: "Auditor, Finance Manager, Compliance Reviewer (view-only)",
  },
  {
    href: "/admin",
    group: "admin",
    label: "Team & Safety",
    labelFor: (caps) => (hasCap(caps, "member.manage") ? "Team & Safety" : "Safety & Tasks"),
    shortDesc: "Manage emergency payment pause, team roles, and background tasks.",
    shortDescFor: (caps) =>
      hasCap(caps, "member.manage")
        ? "Pause payments, manage team members & app keys, and retry failed tasks."
        : "Turn on/off the emergency payment pause and monitor background tasks.",
    icon: "sliders",
    allow: (caps) => hasAnyCap(caps, ["member.manage", "operations.read", "action.halt"]),
    allowedRolesHint: "Workspace Admin, Finance Manager (Safety & Tasks)",
  },
  {
    href: "/modules",
    group: "admin",
    label: "System Features",
    shortDesc: "See which platform safeguards are active now vs. planned next.",
    icon: "layers",
    allow: (caps) => hasAnyCap(caps, ["member.manage", "policy.author", "policy.publish", "operations.read"]),
    allowedRolesHint: "Workspace Admin, Rule Writer, Rule Publisher, Finance Manager",
  },
];

export function visibleNavItems(caps: readonly string[] | undefined): NavItem[] {
  if (!caps) return [];
  return NAV_ITEMS.filter((item) => item.allow(caps));
}

export function groupedNavItems(
  caps: readonly string[] | undefined,
): { group: NavGroupId; title: string; items: NavItem[] }[] {
  const allowed = visibleNavItems(caps);
  const order: NavGroupId[] = ["track", "process", "rules", "admin"];
  return order
    .map((group) => ({
      group,
      title: NAV_GROUP_TITLES[group],
      items: allowed.filter((item) => item.group === group),
    }))
    .filter((section) => section.items.length > 0);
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
      : {
          allowed: false,
          area: "Invoice Details",
          allowedRolesHint: "Finance Operator, Finance Manager, Team Member (view-only), Auditor (view-only)",
        };
  }
  const exact = NAV_ITEMS.find((item) => item.href === pathname);
  if (exact) {
    return exact.allow(caps)
      ? { allowed: true }
      : {
          allowed: false,
          area: exact.label,
          allowedRolesHint: exact.allowedRolesHint,
        };
  }
  return { allowed: true };
}

export function primaryWorkspaceFor(caps: readonly string[] | undefined): { href: string; label: string } {
  if (hasAnyCap(caps, ["policy.author", "policy.publish"])) {
    return { href: "/policies", label: "Open Rules & Limits" };
  }
  if (hasCap(caps, "member.manage")) {
    return { href: "/admin", label: "Open Team & Safety" };
  }
  if (hasCap(caps, "audit.read") && !hasCap(caps, "intake.manage") && !hasCap(caps, "finding.resolve")) {
    return { href: "/audit", label: "Open Activity Log" };
  }
  if (hasCap(caps, "intake.allow")) {
    return { href: "/intake", label: "Open Incoming Inbox" };
  }
  return { href: "/invoices/status", label: "View All Invoices" };
}

export function workspaceScopeBanner(
  roles: readonly string[] | undefined,
  caps: readonly string[] | undefined,
): { badge: string; description: string } {
  const r = new Set(roles ?? []);
  if (r.has("policy_author") && !r.has("policy_publisher")) {
    return {
      badge: "Rule Writer",
      description:
        "You can write, test, and validate automatic rules. Everyday invoice actions, bank matching, and publishing are hidden.",
    };
  }
  if (r.has("policy_publisher") && !r.has("policy_author")) {
    return {
      badge: "Rule Publisher",
      description:
        "You review tested rule drafts and turn them live. Writing rules, editing invoices, and bank matching are hidden.",
    };
  }
  if (r.has("org_admin")) {
    return {
      badge: "Workspace Admin",
      description:
        "You manage team members, app keys, background tasks, and the emergency pause. Financial editing and rules are hidden.",
    };
  }
  if (r.has("auditor")) {
    return {
      badge: "Auditor · View Only",
      description:
        "You can inspect all invoices, rules, bank matches, and the activity log, and download proof packs. Nothing can be edited.",
    };
  }
  if (r.has("manager")) {
    return {
      badge: "Finance Manager",
      description:
        "You approve inbox invoices, clear review flags, confirm bank matches, download proof packs, and control the emergency pause.",
    };
  }
  if (r.has("finance_operator")) {
    return {
      badge: "Finance Operator",
      description:
        "You collect and upload invoices, fix details, run checks, and upload bank statements. Rules, activity logs, and team settings are hidden.",
    };
  }
  if (r.has("compliance_reviewer")) {
    return {
      badge: "Compliance Reviewer",
      description:
        "You review flagged checks and read rules and activity logs. Adding invoices, payments, and team settings are hidden.",
    };
  }
  if (
    r.has("user") ||
    !hasAnyCap(caps, ["case.write", "intake.allow", "policy.author", "policy.publish", "member.manage", "audit.read"])
  ) {
    return {
      badge: "View Only",
      description:
        "You can check the live status, quality score, and tax check of every invoice. All editing buttons are hidden.",
    };
  }
  return {
    badge: "Workspace Ready",
    description: "You only see the pages and buttons that belong to your role.",
  };
}
