/**
 * Security Activity — the audit trail for the signed-in account.
 *
 * Every security-relevant operation (login, key registration, certificate
 * issuance/revocation, signing, verification, encryption, channel events,
 * lab runs) appends a row server-side; this page only reads and filters it.
 */

import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiGet } from "../../../lib/security/api";
import type { AuditLogEntry } from "../../../../shared/types";
import { Badge, Btn, Card, EmptyState, Input, PageHeader, Spinner, formatTime, shortId } from "../ui";

type ResultFilter = "all" | "success" | "failure";

export default function ActivityPage() {
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState<ResultFilter>("all");
  const [query, setQuery] = useState("");

  async function load() {
    setError(null);
    try {
      const res = await apiGet<{ entries: AuditLogEntry[] }>("/api/audit");
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setEntries([]);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    if (!entries) return [];
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (resultFilter !== "all" && entry.result !== resultFilter) return false;
      if (!q) return true;
      return (
        entry.action.toLowerCase().includes(q) ||
        (entry.details ?? "").toLowerCase().includes(q) ||
        (entry.resourceType ?? "").toLowerCase().includes(q)
      );
    });
  }, [entries, resultFilter, query]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Security Activity"
        subtitle="Audit log of security-relevant events for your account. Entries are written by the server as operations happen — this page cannot modify them."
      />

      <Card
        title="Events"
        action={
          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-line overflow-hidden text-xs">
              {(["all", "success", "failure"] as ResultFilter[]).map((option) => (
                <button
                  key={option}
                  onClick={() => setResultFilter(option)}
                  className={`px-2.5 py-1 capitalize ${
                    resultFilter === option ? "bg-accent text-white" : "bg-panel-raised text-text-dim hover:text-text"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter…"
              className="w-40 !py-1"
            />
            <Btn onClick={() => void load()} title="Refresh">
              <RefreshCw size={13} />
            </Btn>
          </div>
        }
      >
        {!entries ? (
          <Spinner label="Loading audit log…" />
        ) : error ? (
          <EmptyState title="Could not load the audit log" hint={error} />
        ) : filtered.length === 0 ? (
          <EmptyState title={entries.length === 0 ? "No recorded events yet" : "No events match the filter"} />
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-wide text-text-dim text-left">
                <th className="py-1.5 pr-3">When</th>
                <th className="py-1.5 pr-3">Result</th>
                <th className="py-1.5 pr-3">Action</th>
                <th className="py-1.5 pr-3">Resource</th>
                <th className="py-1.5">Details</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => (
                <tr key={entry.id} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3 text-text-dim whitespace-nowrap">{formatTime(entry.timestamp)}</td>
                  <td className="py-1.5 pr-3">
                    <Badge tone={entry.result === "success" ? "ok" : "bad"}>{entry.result}</Badge>
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-[11px] text-accent whitespace-nowrap">{entry.action}</td>
                  <td className="py-1.5 pr-3 text-text-dim whitespace-nowrap">
                    {entry.resourceType ?? "—"}
                    {entry.resourceId ? ` ${shortId(entry.resourceId, 6)}` : ""}
                  </td>
                  <td className="py-1.5 text-text-dim">{entry.details ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-[11px] text-text-dim mt-3">
          Showing {filtered.length} of {entries?.length ?? 0} event(s).
        </p>
      </Card>
    </div>
  );
}
