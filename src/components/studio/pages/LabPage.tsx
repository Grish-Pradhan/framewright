/**
 * Security Lab — executes the attack simulations on demand against the live
 * application code (real crypto, real services, throwaway identities).
 *
 * Nothing is pre-recorded: the server generates genuine material, performs
 * the attacker's action, and reports whether the protection held.  If one
 * fails, the failure is displayed, not hidden.
 */

import { useEffect, useState } from "react";
import { CheckCircle2, FlaskConical, XCircle } from "lucide-react";
import { apiGet, apiPost, ApiError } from "../../../lib/security/api";
import type { LabRunResult, LabSimulation } from "../../../../shared/types";
import { Badge, Btn, Card, Notice, PageHeader, Spinner } from "../ui";

interface CatalogueEntry {
  id: string;
  title: string;
  category: string;
  description: string;
  expected: string;
}

export default function LabPage() {
  const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<LabRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ simulations: CatalogueEntry[] }>("/api/lab")
      .then((res) => setCatalogue(res.simulations))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoaded(true));
  }, []);

  async function run() {
    setRunning(true);
    setError(null);
    try {
      const res = await apiPost<{ result: LabRunResult }>("/api/lab/run");
      setResult(res.result);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Security Lab"
        subtitle="Each simulation builds genuine keys, certificates and packages under throwaway identities, performs the attacker's action against the real code paths, and records whether the application rejected it. Results are produced by running the attacks — nothing here is pre-recorded."
      />

      <Card
        title="Attack simulations"
        action={
          <Btn variant="primary" onClick={() => void run()} disabled={running || !loaded} loading={running}>
            <FlaskConical size={14} /> {result ? "Run again" : "Run all simulations"}
          </Btn>
        }
      >
        {error ? <Notice tone="bad">{error}</Notice> : null}
        {running ? (
          <div className="space-y-2">
            <Spinner label="Running attacks against the live application — this creates and cleans up throwaway __lab_* identities…" />
            <p className="text-[11px] text-text-dim">
              Video tampering, key substitution, tampered ciphertext, unauthorized decryption attempts, expired and
              revoked certificates, package substitution, replays, MITM key substitution, forward-secrecy checks,
              channel replay, authorization boundaries and CA chain trust are all exercised.
            </p>
          </div>
        ) : null}

        {!loaded ? <Spinner label="Loading the catalogue…" /> : null}

        {catalogue.length > 0 && !result && !running ? (
          <ul className="space-y-1.5 mt-1">
            {catalogue.map((sim) => (
              <li key={sim.id} className="bg-panel-raised border border-line rounded-md px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge tone="info">{sim.category}</Badge>
                  <span className="font-medium">{sim.title}</span>
                </div>
                <p className="text-text-dim mt-1 leading-relaxed">{sim.description}</p>
                <p className="text-signal/90 mt-0.5">Expected: {sim.expected}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {result ? (
        <Card
          title="Results"
          action={
            <Badge tone={result.failed === 0 ? "ok" : "bad"}>
              {result.passed}/{result.passed + result.failed} protections held · {result.durationMs} ms
            </Badge>
          }
        >
          {result.failed > 0 ? (
            <div className="mb-3">
              <Notice tone="bad">
                {result.failed} simulation(s) did NOT behave as expected. A protection may be broken — inspect the
                failing steps below before trusting this deployment.
              </Notice>
            </div>
          ) : (
            <div className="mb-3">
              <Notice tone="ok">
                Every attack was rejected exactly as designed. This is evidence about <em>this code, on this
                machine, at this moment</em> — not a general proof of security.
              </Notice>
            </div>
          )}

          <div className="space-y-3">
            {result.simulations.map((sim) => (
              <SimulationCard key={sim.id} sim={sim} />
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function SimulationCard({ sim }: { sim: LabSimulation }) {
  return (
    <div className="border border-line rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-panel-raised">
        {sim.passed ? (
          <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
        ) : (
          <XCircle size={15} className="text-red-400 shrink-0" />
        )}
        <span className="text-xs font-semibold flex-1 min-w-0 truncate">{sim.title}</span>
        <Badge tone="info">{sim.category}</Badge>
        <Badge tone={sim.passed ? "ok" : "bad"}>{sim.passed ? "protection held" : "FAILED"}</Badge>
      </div>
      <div className="px-3 py-2 space-y-1">
        <p className="text-[11px] text-text-dim leading-relaxed">{sim.description}</p>
        <p className="text-[11px] text-signal/90">Expected: {sim.expected}</p>
        <ul className="space-y-1 pt-1">
          {sim.steps.map((step, index) => (
            <li key={index} className="flex items-start gap-1.5 text-[11px]">
              {step.ok ? (
                <CheckCircle2 size={12} className="text-emerald-400 mt-0.5 shrink-0" />
              ) : (
                <XCircle size={12} className="text-red-400 mt-0.5 shrink-0" />
              )}
              <span className="min-w-0">
                <span className="font-medium">{step.label}</span>
                <span className="text-text-dim"> — {step.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
