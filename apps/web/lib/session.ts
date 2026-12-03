// Development session: chooses which test person the browser signs in as.
// Production deployments use standard OIDC sign-in instead.

export type DevSession = { subject: string; organizationId: string | null };

const KEY = "finguard.dev-session";

export const PERSONAS = [
  { subject: "operator@acme.test", label: "Finance Operator (Acme)" },
  { subject: "manager@acme.test", label: "Finance Manager (Acme)" },
  { subject: "user@acme.test", label: "Team Member — View Only (Acme)" },
  { subject: "auditor@acme.test", label: "Auditor — View & Export (Acme)" },
  { subject: "author@acme.test", label: "Rule Writer (Acme)" },
  { subject: "publisher@acme.test", label: "Rule Publisher (Acme)" },
  { subject: "admin@acme.test", label: "Workspace Admin (Acme)" },
  { subject: "operator@globex.test", label: "Finance Operator (Globex — Company 2)" },
  { subject: "manager@globex.test", label: "Finance Manager (Globex — Company 2)" },
  { subject: "user@globex.test", label: "Team Member — View Only (Globex — Company 2)" },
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
