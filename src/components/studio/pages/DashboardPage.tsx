/**
 * Security Dashboard — live counters and recent events for this account,
 * straight from `/api/dashboard` (no cached or fabricated numbers).
 */

import { useEffect, useState } from "react";
import { Activity, FlaskConical, KeyRound, PenLine, ShieldCheck } from "lucide-react";
import { useAppView } from "../../../lib/security/appView";
import { apiGet } from "../../../lib/security/api";
import { LOCAL_CA_DISCLAIMER } from "../../../../shared/constants";
import type { SecurityDashboard } from "../../../../shared/types";
import { Badge, Btn, Card, EmptyState, PageHeader, Spinner, Stat, formatTime } from "../ui";

export default function DashboardPage() {
  const setPage = useAppView((s) => s.setPage);
  const [dashboard, setDashboard] = useState<SecurityDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiGet<{ dashboard: SecurityDashboard }>("/api/dashboard")
      .then((res) => {
        if (!cancelled) setDashboard(res.dashboard);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="max-w-3xl space-y-4">
        <PageHeader title="Security Dashboard" />
        <EmptyState title="Could not load the dashboard" hint={error} />
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="max-w-3xl">
        <PageHeader title="Security Dashboard" />
        <Spinner label="Loading security state…" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader
        title="Security Dashboard"
        subtitle="Everything below is counted from the local database at this moment."
      />

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Stat label="Key pairs" value={dashboard.keyPairs} hint="public records in the server DB" />
        <Stat
          label="Certificates"
          value={`${dashboard.activeCertificates}/${dashboard.certificates}`}
          hint={`${dashboard.revokedCertificates} revoked`}
        />
        <Stat label="Signed videos" value={dashboard.signedVideos} hint="stored with verification" />
        <Stat label="Encrypted packages" value={dashboard.encryptedVideos} hint="sent + received" />
        <Stat label="Secure sessions" value={dashboard.secureSessions} hint="forward-secret channels" />
        <Stat
          label="Verifications" value={dashboard.recentVerifications.length} hint="most recent shown below"
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Certificate expiries" action={<Badge tone={dashboard.expiringCertificates.length > 0 ? "warn" : "ok"}>{dashboard.expiringCertificates.length} within 30 days</Badge>}>
          {dashboard.expiringCertificates.length === 0 ? (
            <EmptyState title="No certificates expiring soon" />
          ) : (
            <ul className="space-y-1.5">
              {dashboard.expiringCertificates.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between gap-2 text-xs bg-panel-raised border border-line rounded-md px-3 py-2">
                  <span className="truncate">{entry.subject}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    <Badge tone="warn">{entry.daysLeft}d left</Badge>
                    <Btn onClick={() => setPage("certificates")}>Manage</Btn>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent verifications">
          {dashboard.recentVerifications.length === 0 ? (
            <EmptyState title="No verification attempts yet" hint="Use the Verify Video page." />
          ) : (
            <ul className="space-y-1.5">
              {dashboard.recentVerifications.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 text-xs">
                  <Badge tone={entry.result === "success" ? "ok" : "bad"}>{entry.result}</Badge>
                  <span className="truncate flex-1">{entry.details ?? entry.action}</span>
                  <span className="text-text-dim shrink-0">{formatTime(entry.timestamp)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Recent security activity">
        {dashboard.recentAudit.length === 0 ? (
          <EmptyState title="Nothing recorded yet" />
        ) : (
          <ul className="space-y-1.5">
            {dashboard.recentAudit.map((entry) => (
              <li key={entry.id} className="flex items-center gap-2 text-xs border-b border-line/60 pb-1.5 last:border-0">
                <Badge tone={entry.result === "success" ? "ok" : "bad"}>{entry.result}</Badge>
                <span className="font-mono text-[11px] text-accent">{entry.action}</span>
                <span className="truncate flex-1 text-text-dim">{entry.details ?? entry.resourceType ?? ""}</span>
                <span className="text-text-dim shrink-0">{formatTime(entry.timestamp)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3">
          <Btn onClick={() => setPage("activity")}>
            <Activity size={13} /> Full activity log
          </Btn>
        </div>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Btn variant="primary" onClick={() => setPage("sign")}>
          <PenLine size={13} /> Sign a video
        </Btn>
        <Btn onClick={() => setPage("verify")}>
          <ShieldCheck size={13} /> Verify a video
        </Btn>
        <Btn onClick={() => setPage("keys")}>
          <KeyRound size={13} /> Manage keys
        </Btn>
        <Btn onClick={() => setPage("lab")}>
          <FlaskConical size={13} /> Run attack simulations
        </Btn>
      </div>

      <p className="text-[11px] text-text-dim/80 leading-relaxed border-t border-line pt-3">{LOCAL_CA_DISCLAIMER}</p>
    </div>
  );
}
