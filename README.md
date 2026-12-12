# FinGuard — automate your finance process, from bill to bank

FinGuard is a working name. It takes a vendor bill from the moment it arrives to the bank's approval: it collects the bill into a separate inbox, scores its quality, checks the GST and tax maths and the vendor's bank details, waits for a Finance Manager to approve it, lets published rules authorize and lock the payment, and sends it to the bank. When the bank approves, the dashboard shows "Approved by bank" live.

This repository implements the first release described in the [FinGuard blueprint](fintech-guardrails-blueprint/README.md): bill intake and preflight, one-to-one reconciliation investigation and **simulated** payment controls with a demo bank, built on a shared control platform that the other five modules will reuse.

> Status: prototype on synthetic data. No live provider integration, deployment, customer or performance result is claimed. Payments run against a simulator.

## Live demo

- Website: https://finguard-website-ten.vercel.app (includes a two-minute "try it yourself" walkthrough)
- Dashboard: https://finguard-dashboard.vercel.app (opens on the sign-in page; pick a role)
- Demo bank: https://finguard-dashboard.vercel.app/bank (Sandbox Settlement Bank; approve or reject the payments FinGuard sends)
- API: https://finguard-api-iota.vercel.app (`/healthz`, `/v1/meta`)

Hosted free on Vercel with Neon PostgreSQL, demo data only, test sign-in. The website and dashboard redeploy on every push to `main`; the API is deployed from [deploy/vercel-api](deploy/vercel-api/README.md).

## What it does

```text
email / upload / vendor portal ─► separate inbox ─► quarantine & verify ─► read (cited)
   ─► 0–100 quality score + GSTIN & tax check + changed bank details flagged
   ─► Finance Manager approves (or auto-approve for clean Tier A/B bills on a trusted source)
   ─► frozen snapshot ─► deterministic policy checks ─► proposal (server digest)
   ─► authorized by published rules ─► locked re-check + spend reservation
   ─► sent to the bank ─► bank approves or rejects (demo bank) ─► signed webhook
   ─► "Approved by bank" shown live ─► audit export
   (lost reply? reconcile the status, never resend)
```

### Roles

| Role | Sees | Does |
|---|---|---|
| Finance Operator | Inbox, Bills, Bank Details | Receives bills by email or upload and checks the details read from each PDF |
| Finance Manager | Approvals, Bills, Bank Details, History | Approves or rejects each bill and reviews vendor bank details |
| Policy Author | Rules | Writes the rules that decide which approved bills can be paid without further review |
| Auditor | Bills, Bank Details, History | Reads everything, changes nothing |
| Admin | Rules, Settings | Manages the team and publishes rules |
| Demo bank | `/bank` (separate screen) | Approves or rejects each payment FinGuard sends |

Everyone sees the live dashboard. Each role sees only the pages for its own job.

### Demo bank

The bank screen at `/bank` on the dashboard (and a plain version at `/bank` on the API) lists every payment FinGuard has sent. Approving one settles it through the same signed webhook a real provider would send; rejecting one fails it. Each payment can be decided once. The dashboard, Bills and Bank Details update within a few seconds without a reload.

It is a simulator, so it only runs when `FINGUARD_ENV` is `development` or `test`, and every call needs the `X-Bank-Key` header to match `FINGUARD_BANK_PORTAL_KEY` (demo default `dev-bank-portal-key`, already filled in on the bank screen).

| Area | Where | Guarantees tested |
|---|---|---|
| Tenancy | `backend/persistence`, `backend/identity` | Composite keys, PostgreSQL `FORCE ROW LEVEL SECURITY`, non-owner runtime role, 404 across tenants, membership re-checked every request |
| Evidence | `backend/evidence` | Hash/size/type/malware verification before parsing; signed short-lived grants; append-only evidence items |
| Intake | `backend/intake` | Separate inbox database, email/upload/portal collection, content-hash updates, 0–100 quality score, GSTIN checksum and CGST/SGST/IGST checks, manager approval, auto-approve only for clean Tier A/B bills on a source a manager enabled |
| Bank | `apps/api/routes/bank.py` | Key-protected demo bank; approve settles and reject fails through the signed webhook; one decision per payment; live dashboard notice |
| Policies | `backend/policies` | Typed declarative rules, regression scenarios, independent publisher, replayable evaluations; crashes are never a pass |
| M1 Invoices | `backend/modules/invoices` | Exact arithmetic, paid/open/similar duplicates, payee verification by a second person, versioned corrections |
| AI | `backend/ai`, `backend/adapters/models` | Schema-validated output, citations checked against source text, embedded instructions flagged, outage → manual entry |
| M5 Gateway | `backend/actions` | Server-frozen payload digest, authorization by published rules, expiry, staleness, emergency stop, no overspend under concurrency, lost responses reconciled without resubmission |
| M2 Reconciliation | `backend/modules/reconciliation` | Idempotent imports with lineage, exact one-to-one proposals only, exceptions for fees/splits/FX/ambiguity, one active allocation per row |
| Audit | `backend/telemetry/audit.py`, `backend/audit` | Append-only history, sealed purpose-scoped exports without restricted data |
| Web | `apps/web` | Dashboard and demo bank, typed from `contracts/openapi.json`; strict per-role pages |
| Website | `apps/landing` | Public site with the bill-to-bank story and a try-it-yourself guide |

Modules M3 (AML), M4 (chargebacks), M6 (underwriting), M7 (communications) and M8 (KYC/KYB) have input contracts and activation gates in `backend/modules/gated.py` but no evaluators, by design.

## Run it locally

Requirements: Python 3.12 with [uv](https://docs.astral.sh/uv/), Node 22.

```bash
uv sync
```

```bash
PYTHONPATH=. uv run python scripts/seed_demo.py
```

```bash
uv run uvicorn apps.api.main:app --port 8000
```

```bash
uv run python -m apps.worker.main
```

```bash
npm --prefix apps/web install && npm --prefix apps/web run dev
```

Open http://localhost:3000 and pick a role: Finance Operator, Finance Manager, Policy Author, Auditor or Admin (demo company Acme Distributors). To play the bank, open http://localhost:3000/bank; the demo access key is filled in. Local development uses SQLite under `var/`; delete that folder to reseed.

To try the whole loop: sign in as the Finance Operator and use **Send a test bill** in the Inbox, sign in as the Finance Manager and approve it under Approvals, then approve the payment at the demo bank and watch Bills and Bank Details switch to "Approved by bank".

The public website runs separately:

```bash
npm --prefix apps/landing install && npm --prefix apps/landing run dev
```

It serves on http://localhost:3001 and links to the dashboard at `NEXT_PUBLIC_DASHBOARD_URL` (default http://localhost:3000).

### Real dataset run (Hugging Face)

With the API and worker running, this pushes the 26 test invoices of the public [katanaml-org/invoices-donut-data-v1](https://huggingface.co/datasets/katanaml-org/invoices-donut-data-v1) dataset through the whole product under a third tenant, Harbor Lane Supply Co. (USD):

```bash
PYTHONPATH=. uv run python scripts/import_hf_invoices.py
```

It fetches the labelled fields (not the images) once into `var/hf/`, publishes USD policies through the author/publisher flow, then for every invoice runs upload, extraction, confirmation against the labels, the checks, a simulated payment batch, a vendor resubmission and a reconciliation import. Sign in as `operator@harbor.test`, `approver@harbor.test`, `controller@harbor.test` or `auditor@harbor.test` to work the results. The dataset's companies are generated rather than real businesses, and its labelling mistakes are kept on purpose: a total with a stray digit, mistyped IBANs and a shifted seller label. There is no OCR yet, so each invoice is rendered from its labels into a text PDF before extraction.

With Docker instead (PostgreSQL with row-level security):

```bash
docker compose up --build
```

```bash
docker compose run --rm api python scripts/seed_demo.py
```

## Tests

```bash
uv run pytest
```

Runs against a real PostgreSQL 16 (embedded via `pgserver`, or `FINGUARD_TEST_DATABASE_URL` in CI) so row-level security, `SKIP LOCKED` claiming and concurrent reservations are exercised. `FINGUARD_TEST_BACKEND=sqlite uv run pytest` runs the same suite on SQLite (RLS and race tests skipped).

After API changes, regenerate the contract and client:

```bash
PYTHONPATH=. uv run python scripts/export_openapi.py && npm --prefix apps/web run gen:api
```

New migrations are generated against a fresh embedded PostgreSQL; add `rls.tenant_table(...)` for new tenant tables:

```bash
PYTHONPATH=. uv run python scripts/new_migration.py "describe change"
```

## Layout

```text
apps/api            FastAPI routes (thin: authenticate, validate, call services)
apps/worker         durable job runner
apps/web            Next.js dashboard and demo bank
apps/landing        Next.js public website
backend/            shared platform + workflow modules (modular monolith)
contracts/          generated OpenAPI contract
migrations/         Alembic migrations incl. RLS policies and append-only triggers
infrastructure/     local Postgres init and the pilot AWS mapping
docs/adr/           architecture decision records
fintech-guardrails-blueprint/   product, architecture and design blueprint
```

See [docs/adr](docs/adr/README.md) for the decisions behind the code and [infrastructure](infrastructure/README.md) for deployment notes.
