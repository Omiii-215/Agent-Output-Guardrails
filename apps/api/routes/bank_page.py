# ruff: noqa: E501
"""HTML for the bank portal at /bank. Self-contained: no build step, same origin as the API."""

BANK_PAGE_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sandbox Settlement Bank · Payments Desk</title>
<style>
  :root { --navy:#0b2545; --navy2:#13315c; --ink:#1b2430; --muted:#5b6b7f; --line:#dde3ea;
          --bg:#f4f6f9; --ok:#137a4b; --okbg:#e3f4ea; --bad:#b42318; --badbg:#fdeceb;
          --wait:#9a6700; --waitbg:#fff4d6; }
  * { box-sizing:border-box; }
  [hidden] { display:none !important; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
         background:var(--bg); color:var(--ink); }
  header { background:var(--navy); color:#fff; padding:16px 28px; display:flex; align-items:center;
           justify-content:space-between; gap:16px; flex-wrap:wrap; }
  .brand { display:flex; align-items:center; gap:12px; }
  .logo { width:38px; height:38px; border-radius:8px; background:#fff; color:var(--navy);
          display:grid; place-items:center; font-weight:800; letter-spacing:.5px; }
  .brand b { display:block; font-size:17px; }
  .brand span { font-size:12px; opacity:.75; }
  .live { font-size:12px; display:flex; align-items:center; gap:8px; opacity:.9; }
  .dot { width:8px; height:8px; border-radius:50%; background:#3ddc84; box-shadow:0 0 0 3px rgba(61,220,132,.25); }
  main { max-width:1180px; margin:0 auto; padding:24px 20px 60px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:20px; margin-bottom:18px; }
  h1 { font-size:22px; margin:0 0 4px; color:var(--navy); }
  h2 { font-size:16px; margin:0 0 12px; color:var(--navy); }
  p.sub { margin:0; color:var(--muted); font-size:14px; }
  .stats { display:grid; grid-template-columns:repeat(3,1fr); gap:14px; margin:18px 0; }
  .stat { background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .stat small { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.4px; }
  .stat div { font-size:28px; font-weight:700; margin-top:4px; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th { text-align:left; font-size:12px; color:var(--muted); font-weight:600; text-transform:uppercase;
       letter-spacing:.3px; padding:8px 10px; border-bottom:2px solid var(--line); }
  td { padding:12px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
  .mono { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; }
  .muted { color:var(--muted); font-size:12px; }
  .amt { font-weight:700; white-space:nowrap; }
  .pill { display:inline-block; padding:3px 9px; border-radius:999px; font-size:12px; font-weight:600; }
  .pill.wait { background:var(--waitbg); color:var(--wait); }
  .pill.ok { background:var(--okbg); color:var(--ok); }
  .pill.bad { background:var(--badbg); color:var(--bad); }
  button { font:inherit; border-radius:7px; padding:8px 14px; cursor:pointer; border:1px solid transparent; font-weight:600; }
  .approve { background:var(--ok); color:#fff; }
  .reject { background:#fff; color:var(--bad); border-color:#f1b8b3; }
  .primary { background:var(--navy); color:#fff; }
  .link { background:none; color:#fff; border-color:rgba(255,255,255,.35); padding:6px 12px; font-size:13px; }
  button:disabled { opacity:.5; cursor:default; }
  .actions { display:flex; gap:8px; flex-wrap:wrap; }
  input { font:inherit; padding:10px 12px; border:1px solid var(--line); border-radius:7px; width:100%; }
  .signin { max-width:420px; margin:60px auto; }
  .signin form { display:grid; gap:12px; margin-top:16px; }
  .err { color:var(--bad); font-size:13px; min-height:18px; }
  .toast { position:fixed; right:20px; bottom:20px; background:var(--navy); color:#fff; padding:12px 16px;
           border-radius:8px; font-size:14px; box-shadow:0 6px 24px rgba(0,0,0,.18); display:none; max-width:420px; }
  .empty { text-align:center; color:var(--muted); padding:26px 0; }
  .note { font-size:12px; color:var(--muted); margin-top:28px; text-align:center; }
  @media (max-width:760px) { .stats { grid-template-columns:1fr; } .hide-sm { display:none; } }
</style>
</head>
<body>
<header>
  <div class="brand">
    <div class="logo">SSB</div>
    <div><b>Sandbox Settlement Bank</b><span>Payments desk &middot; connected to FinGuard</span></div>
  </div>
  <div class="live" id="liveBox" hidden>
    <span class="dot"></span><span id="liveText">Live</span>
    <button class="link" id="signOut">Sign out</button>
  </div>
</header>

<main>
  <section class="card signin" id="signin">
    <h1>Bank officer sign-in</h1>
    <p class="sub">Payments sent by FinGuard wait here until the bank approves them.</p>
    <form id="signinForm">
      <input id="key" type="password" autocomplete="current-password" placeholder="Bank access key" required>
      <button class="primary" type="submit">Sign in</button>
      <div class="err" id="signinErr"></div>
    </form>
  </section>

  <section id="desk" hidden>
    <h1>Incoming payments</h1>
    <p class="sub">Each payment was approved in FinGuard and passed its payment rules. Approve to pay the vendor, or reject it.</p>
    <div class="stats">
      <div class="stat"><small>Waiting for approval</small><div id="sWait">0</div></div>
      <div class="stat"><small>Approved</small><div id="sOk" style="color:var(--ok)">0</div></div>
      <div class="stat"><small>Rejected</small><div id="sBad" style="color:var(--bad)">0</div></div>
    </div>

    <div class="card">
      <h2>Waiting for approval</h2>
      <table>
        <thead><tr>
          <th>Received</th><th>From</th><th>Pay to</th><th class="hide-sm">Account</th>
          <th>Amount</th><th class="hide-sm">FinGuard bill</th><th></th>
        </tr></thead>
        <tbody id="waiting"></tbody>
      </table>
    </div>

    <div class="card">
      <h2>Decided</h2>
      <table>
        <thead><tr>
          <th>Received</th><th>From</th><th>Pay to</th><th>Amount</th>
          <th class="hide-sm">Bank ref</th><th>Status</th>
        </tr></thead>
        <tbody id="decided"></tbody>
      </table>
    </div>
    <p class="note">Simulated bank for demonstrations. No real money moves.</p>
  </section>
</main>
<div class="toast" id="toast"></div>

<script>
(() => {
  const KEY_STORE = "ssb.bank-key";
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;","'":"&#39;"}[c]));
  let timer = null, busy = false;

  const key = () => sessionStorage.getItem(KEY_STORE);
  const when = (iso) => { const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z");
    return d.toLocaleString([], {day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit"}); };

  async function call(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { "Content-Type": "application/json",
      "X-Bank-Key": key() || "", ...(opts.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(body?.error?.message || body?.detail || ("Error " + res.status));
      e.status = res.status; throw e; }
    return body;
  }

  function toast(msg) { const t = $("toast"); t.textContent = msg; t.style.display = "block";
    clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = "none"), 4000); }

  function payee(i) {
    return `<div>${esc(i.payee || i.account_holder || "Vendor")}</div>` +
      (i.ifsc ? `<div class="muted mono">${esc(i.ifsc)}</div>` : "");
  }

  function render(data) {
    $("sWait").textContent = data.summary.waiting;
    $("sOk").textContent = data.summary.approved;
    $("sBad").textContent = data.summary.rejected;
    const waiting = data.items.filter((i) => i.state === "ACCEPTED");
    const decided = data.items.filter((i) => i.state !== "ACCEPTED").slice(0, 25);
    $("waiting").innerHTML = waiting.length ? waiting.map((i) => `
      <tr>
        <td class="muted">${esc(when(i.received_at))}</td>
        <td>${esc(i.payer || "Unknown company")}</td>
        <td>${payee(i)}</td>
        <td class="hide-sm mono">${esc(i.account_masked || "—")}</td>
        <td class="amt">${esc(i.amount)}</td>
        <td class="hide-sm"><div>${esc(i.invoice_number || "—")}</div><div class="muted mono">${esc(i.bank_reference)}</div></td>
        <td><div class="actions">
          <button class="approve" data-id="${esc(i.id)}" data-d="APPROVE">Approve</button>
          <button class="reject" data-id="${esc(i.id)}" data-d="REJECT">Reject</button>
        </div></td>
      </tr>`).join("") : `<tr><td colspan="7" class="empty">No payments waiting. New ones appear here as FinGuard sends them.</td></tr>`;
    $("decided").innerHTML = decided.length ? decided.map((i) => {
      const ok = i.state === "SETTLED";
      return `<tr>
        <td class="muted">${esc(when(i.received_at))}</td>
        <td>${esc(i.payer || "Unknown company")}</td>
        <td>${payee(i)}</td>
        <td class="amt">${esc(i.amount)}</td>
        <td class="hide-sm mono">${esc(i.bank_reference)}</td>
        <td><span class="pill ${ok ? "ok" : "bad"}">${ok ? "Approved &amp; paid" : i.state === "REVERSED" ? "Reversed" : "Rejected"}</span></td>
      </tr>`; }).join("") : `<tr><td colspan="6" class="empty">Nothing decided yet.</td></tr>`;
  }

  async function refresh() {
    if (busy) return;
    try { render(await call("/v1/bank/transfers")); $("liveText").textContent = "Live · connected to FinGuard"; }
    catch (e) { if (e.status === 401) return signOut("Your access key is no longer valid.");
      $("liveText").textContent = "Reconnecting…"; }
  }

  function showDesk() { $("signin").hidden = true; $("desk").hidden = false; $("liveBox").hidden = false;
    refresh(); clearInterval(timer); timer = setInterval(refresh, 3000); }

  function signOut(msg) { sessionStorage.removeItem(KEY_STORE); clearInterval(timer);
    $("desk").hidden = true; $("liveBox").hidden = true; $("signin").hidden = false;
    $("signinErr").textContent = msg || ""; }

  $("signinForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    sessionStorage.setItem(KEY_STORE, $("key").value.trim());
    try { await call("/v1/bank/transfers"); $("key").value = ""; showDesk(); }
    catch (e) { signOut(e.status === 401 ? "That access key is not right." : e.message); }
  });
  $("signOut").addEventListener("click", () => signOut());

  $("waiting").addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button[data-id]");
    if (!btn) return;
    const approve = btn.dataset.d === "APPROVE";
    if (!approve && !confirm("Reject this payment? FinGuard will be told immediately.")) return;
    busy = true;
    document.querySelectorAll("#waiting button").forEach((b) => (b.disabled = true));
    try {
      const r = await call(`/v1/bank/transfers/${btn.dataset.id}/decision`,
        { method: "POST", body: JSON.stringify({ decision: btn.dataset.d }) });
      toast(`${approve ? "Approved" : "Rejected"} ${r.invoice_number || r.bank_reference}. FinGuard has been updated.`);
    } catch (e) { toast(e.message); }
    finally { busy = false; refresh(); }
  });

  if (key()) showDesk();
})();
</script>
</body>
</html>
"""
