"use client";

import { DASHBOARD_URL, BANK_URL } from "@/lib/constants";
import { useInView } from "@/lib/hooks";

const MANAGER_URL = `${DASHBOARD_URL}/login?persona=manager`;
const OPERATOR_URL = `${DASHBOARD_URL}/login?persona=operator`;

const STEPS = [
  {
    n: "01",
    who: "You, as Finance Manager",
    title: "Sign in to the dashboard",
    detail: "One click, no password. You land in the demo company, Acme Distributors.",
    status: null,
    link: { label: "Sign in as Manager", href: MANAGER_URL },
  },
  {
    n: "02",
    who: "You, as Finance Manager",
    title: "Approve a bill",
    detail:
      "Open Approvals. Each bill shows its quality score, tax check and bank details. Click Approve; the rules lock the payment and send it to the bank.",
    status: { label: "Waiting for bank", tone: "wait" },
    link: null,
  },
  {
    n: "03",
    who: "You, as the bank",
    title: "Approve it at the demo bank",
    detail:
      "The access key is already filled in. Click Sign in to the bank, find the bill under Waiting for approval and click Approve.",
    status: null,
    link: { label: "Open the demo bank", href: BANK_URL },
  },
  {
    n: "04",
    who: "Back in FinGuard",
    title: "Watch it update live",
    detail:
      "Go back to the dashboard tab. Bills and Bank Details switch to Approved by bank within a few seconds, without a reload.",
    status: { label: "Approved by bank", tone: "done" },
    link: null,
  },
] as const;

export default function TryItGuide() {
  const [ref, inView] = useInView(0.15);

  return (
    <section
      ref={ref as React.RefObject<HTMLElement>}
      id="try-it-yourself"
      className="bg-bone py-24 md:py-32 border-b border-ledger/30"
    >
      <div className="container-page">
        <span className="font-mono text-xs sm:text-sm text-vermilion font-bold tracking-widest uppercase">
          Try it yourself · about 2 minutes
        </span>

        <div className="mt-4 pb-8 border-b-2 border-ledger flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <h2 className="font-display font-900 display-2xl uppercase text-ink">
              Approve a bill.
              <br />
              <span className="text-vermilion">Then be the bank.</span>
            </h2>
            <p className="font-accent italic text-xl md:text-2xl text-ink/75 mt-4 max-w-2xl">
              Play both sides of a payment in the live demo: approve it as the Finance Manager, approve
              it again as the bank, and watch FinGuard catch up on its own.
            </p>
          </div>
          <span className="font-mono text-[11px] uppercase tracking-wider text-ink/60 bg-white border border-ledger px-3 py-1.5 rounded self-start md:self-auto">
            Demo data · no real money
          </span>
        </div>

        <ol className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5 mt-10">
          {STEPS.map((step, i) => (
            <li
              key={step.n}
              className={`relative bg-white border-2 border-ink rounded-xl p-6 flex flex-col shadow-[3px_3px_0_#0C0C0D] transition-all duration-700 ${
                inView ? "opacity-100 translate-y-0" : "opacity-0 translate-y-8"
              }`}
              style={{ transitionDelay: `${100 + i * 100}ms` }}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="font-display font-[900] text-4xl text-ink leading-none">{step.n}</span>
                <span className="font-mono text-[10.5px] uppercase tracking-wider text-ink/50 text-right">
                  {step.who}
                </span>
              </div>

              <h3 className="font-display font-bold text-xl uppercase text-ink mt-4 leading-snug">
                {step.title}
              </h3>
              <p className="font-body text-sm text-ink/70 mt-2 leading-relaxed flex-1">{step.detail}</p>

              <div className="mt-5 pt-4 border-t border-ledger min-h-[3rem] flex items-center">
                {step.link ? (
                  <a
                    href={step.link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded bg-vermilion text-white hover:bg-ink transition-colors"
                  >
                    {step.link.label} ↗
                  </a>
                ) : step.status ? (
                  <span className="inline-flex items-center gap-2 font-mono text-xs">
                    <span className="text-ink/50 uppercase tracking-wider">Status</span>
                    <span
                      className={`font-bold uppercase tracking-wider px-2.5 py-1 rounded-full ${
                        step.status.tone === "done"
                          ? "bg-verify/15 text-ink border border-verify"
                          : "bg-vermilion/10 text-vermilion border border-vermilion/40"
                      }`}
                    >
                      {step.status.label}
                    </span>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ol>

        <p className="font-body text-sm text-ink/60 mt-8">
          No bills waiting in Approvals?{" "}
          <a
            href={OPERATOR_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-vermilion underline-offset-4 hover:text-vermilion"
          >
            Sign in as the Finance Operator
          </a>{" "}
          and use <strong className="text-ink">Send a test bill</strong> in the Inbox first.
        </p>
      </div>
    </section>
  );
}
