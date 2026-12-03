"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Loading, Section } from "@/components/ui";

type Module = {
  code: string;
  number: number;
  name: string;
  stage: string;
  enabled: boolean;
  simulation_only: boolean;
  summary: string;
  activation_gate: string;
};

export default function Modules() {
  const modules = useQuery({ queryKey: ["modules"], queryFn: () => api<Module[]>("/v1/modules") });
  if (modules.isLoading) return <Loading />;

  const active = (modules.data ?? []).filter((m) => m.enabled);
  const planned = (modules.data ?? []).filter((m) => !m.enabled);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">System Features</h1>
        <p className="page-description mt-1">
          See which financial safeguards are active today and which ones are planned for future releases.
        </p>
      </div>

      <Section
        step="Active Now"
        title={`Live Features (${active.length})`}
        subtitle="Built and running right now (payments run in test mode)."
      >
        <ul className="grid gap-4 sm:grid-cols-2">
          {active.map((m) => (
            <li key={m.code} className="field-group">
              <div className="flex items-center justify-between gap-2">
                <h3 className="section-title" style={{ fontSize: "1.05rem" }}>
                  {m.name}
                </h3>
                <span className="status-badge status-pass">
                  {m.simulation_only ? "Active · Test Mode" : "Active"}
                </span>
              </div>
              <p className="text-sm text-secondary">{m.summary}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        step="Roadmap"
        title={`Coming Soon (${planned.length})`}
        subtitle="Planned safeguards that stay turned off until verified."
      >
        <ul className="grid gap-4 sm:grid-cols-2">
          {planned.map((m) => (
            <li key={m.code} className="field-group" style={{ opacity: 0.72 }}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="section-title" style={{ fontSize: "1.05rem" }}>
                  {m.name}
                </h3>
                <span className="status-badge status-neutral">Coming Soon</span>
              </div>
              <p className="text-sm text-secondary">{m.summary}</p>
              <p className="muted text-xs">Requirement before launch: {m.activation_gate}</p>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
