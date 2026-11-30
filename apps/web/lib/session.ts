// Development session: who the browser acts as. In development and test the API
// accepts an X-Dev-User header (the stub refuses to start elsewhere). Staging and
// production use OIDC sign-in instead; this module is the only place that changes.

export type DevSession = { subject: string; organizationId: string | null };

const KEY = "finguard.dev-session";

export const PERSONAS = [
  { subject: "operator@acme.test", label: "Finance operator (Acme)" },
  { subject: "manager@acme.test", label: "Finance manager (Acme)" },
  { subject: "user@acme.test", label: "Standard user (Acme — live status view)" },
  { subject: "auditor@acme.test", label: "Auditor (Acme — read-only & export)" },
  { subject: "author@acme.test", label: "Policy author (Acme)" },
  { subject: "publisher@acme.test", label: "Policy publisher (Acme)" },
  { subject: "admin@acme.test", label: "Organization administrator (Acme)" },
  { subject: "operator@globex.test", label: "Globex operator (second company)" },
  { subject: "manager@globex.test", label: "Globex manager (second company)" },
  { subject: "user@globex.test", label: "Globex user (second company)" },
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
    // Storage can be unavailable (private mode); the session then lasts for the page only.
  }
}
