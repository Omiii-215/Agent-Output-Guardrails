// Development session: chooses which test person the browser signs in as.
// Production deployments use standard OIDC sign-in instead.

export type DevSession = { subject: string; organizationId: string | null };

const KEY = "finguard.dev-session";

export const PERSONAS = [
  {
    subject: "operator@acme.test",
    label: "Finance Operator",
    does: "Receives bills by email or upload and checks the details read from each PDF.",
  },
  {
    subject: "manager@acme.test",
    label: "Finance Manager",
    does: "Approves or rejects bills and reviews vendor bank details.",
  },
  {
    subject: "author@acme.test",
    label: "Policy Author",
    does: "Writes the rules that decide which bills can be paid automatically.",
  },
  {
    subject: "auditor@acme.test",
    label: "Auditor",
    does: "Reads every bill and the full history. Changes nothing.",
  },
  {
    subject: "admin@acme.test",
    label: "Admin",
    does: "Manages the team and publishes rules written by the Policy Author.",
  },
];

export function loadSession(): DevSession | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as DevSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: DevSession | null): void {
  try {
    if (session) window.localStorage.setItem(KEY, JSON.stringify(session));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable (private mode); session lasts for this tab only.
  }
}
