/**
 * Certificate Manager — the local PKI surface: CA information, issuance,
 * validation, revocation, trust anchors and external certificate import.
 *
 * Every certificate shown here was issued by (or imported into) the local
 * demonstration CA.  Trust decisions come from the server's single validation
 * point, which checks chain → CA, validity window, revocation and purpose.
 */

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Download, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { apiDownload, apiGet, apiPost, apiDelete, ApiError, saveBlob } from "../../../lib/security/api";
import type {
  CertificateDetails,
  CertificateRecord,
  CertificateValidationResult,
  KeyPairRecord,
  RevocationRecord,
} from "../../../../shared/types";
import { LOCAL_CA_DISCLAIMER } from "../../../../shared/constants";
import {
  Badge,
  Btn,
  Card,
  Checks,
  EmptyState,
  Fingerprint,
  Notice,
  PageHeader,
  Select,
  Spinner,
  formatTime,
} from "../ui";

interface CaInfo {
  name: string;
  subject: string;
  serialNumber: string;
  fingerprint: string;
  issuedAt: number;
  expiresAt: number;
}

interface ValidationChecks {
  validation: CertificateValidationResult;
}

export default function CertificatesPage() {
  const user = useAuth((s) => s.user);

  const [certificates, setCertificates] = useState<CertificateDetails[]>([]);
  const [ca, setCa] = useState<CaInfo | null>(null);
  const [revocations, setRevocations] = useState<RevocationRecord[]>([]);
  const [trusted, setTrusted] = useState<{ certificateId: string }[]>([]);
  const [keys, setKeys] = useState<KeyPairRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ certificate: CertificateDetails; validation: CertificateValidationResult } | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  const [issueKey, setIssueKey] = useState("");
  const [issueBusy, setIssueBusy] = useState(false);
  const [importPem, setImportPem] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [validatePem, setValidatePem] = useState("");
  const [validateBusy, setValidateBusy] = useState(false);
  const [pemValidation, setPemValidation] = useState<CertificateValidationResult | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [certRes, caRes, revRes, keyRes, trustRes] = await Promise.all([
        apiGet<{ certificates: CertificateDetails[] }>("/api/certificates"),
        apiGet<{ ca: CaInfo }>("/api/certificates/ca"),
        apiGet<{ revocations: RevocationRecord[] }>("/api/certificates/revocations"),
        apiGet<{ keys: KeyPairRecord[] }>("/api/keys"),
        apiGet<{ trusted: { certificateId: string }[] }>("/api/certificates/trusted"),
      ]);
      setCertificates(certRes.certificates);
      setCa(caRes.ca);
      setRevocations(revRes.revocations);
      setKeys(keyRes.keys);
      setTrusted(trustRes.trusted);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Keys that do not yet have a certificate. */
  const certlessKeys = keys.filter(
    (key) => key.source !== "imported" && !certificates.some((cert) => cert.keyPairId === key.id)
  );

  async function openDetail(id: string) {
    if (expandedId === id) {
      setExpandedId(null);
      setDetail(null);
      return;
    }
    setDetailBusy(true);
    setError(null);
    try {
      const res = await apiGet<{ certificate: CertificateDetails; validation: CertificateValidationResult }>(
        `/api/certificates/${id}`
      );
      setDetail(res);
      setExpandedId(id);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setDetailBusy(false);
    }
  }

  async function issue() {
    if (!issueKey) return;
    setIssueBusy(true);
    setError(null);
    setNotice(null);
    try {
      const key = keys.find((k) => k.id === issueKey);
      const purpose = key?.keyType === "encryption" ? "encryption" : "signing";
      await apiPost("/api/certificates", { keyPairId: issueKey, purpose });
      setNotice("Certificate issued by the local CA.");
      setIssueKey("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setIssueBusy(false);
    }
  }

  async function revoke(cert: CertificateRecord) {
    const reason = window.prompt(`Revocation reason for ${cert.subject}:`, "key compromised");
    if (!reason?.trim()) return;
    setError(null);
    try {
      await apiPost(`/api/certificates/${cert.id}/revoke`, { reason: reason.trim() });
      setNotice("Certificate revoked — it will fail validation from now on.");
      setExpandedId(null);
      setDetail(null);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    }
  }

  async function revalidate(cert: CertificateRecord) {
    setDetailBusy(true);
    try {
      const res = await apiPost<ValidationChecks>(`/api/certificates/${cert.id}/validate`);
      setDetail((prev) => (prev ? { ...prev, validation: res.validation } : prev));
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setDetailBusy(false);
    }
  }

  async function importCertificate() {
    setImportBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiPost("/api/certificates/import", { pem: importPem.trim() });
      setNotice("Certificate imported. It is stored as external/untrusted until explicitly trusted.");
      setImportPem("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setImportBusy(false);
    }
  }

  async function validateEnteredPem() {
    setValidateBusy(true);
    setError(null);
    setPemValidation(null);
    try {
      const res = await apiPost<{ validation: CertificateValidationResult }>("/api/certificates/validate", {
        pem: validatePem.trim(),
      });
      setPemValidation(res.validation);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setValidateBusy(false);
    }
  }

  async function toggleTrust(cert: CertificateRecord, trusted: boolean) {
    setError(null);
    try {
      if (trusted) {
        await apiDelete(`/api/certificates/trusted/${cert.id}`);
        setNotice("Trust anchor removed.");
      } else {
        await apiPost("/api/certificates/trusted", { certificateId: cert.id });
        setNotice("Certificate added to your explicit trust anchors.");
      }
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Certificate Manager"
        subtitle="X.509 certificates bind a public key to an identity. This CA runs on your machine: certificates are cryptographically sound within this system, but they are NOT trusted by browsers or operating systems outside it."
      />

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {/* CA ------------------------------------------------------------ */}
      {ca ? (
        <Card title="Local certificate authority" action={<Badge tone="warn">local demonstration CA</Badge>}>
          <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs mb-3">
            <span>
              <span className="text-text-dim">Subject:</span> {ca.subject}
            </span>
            <span>
              <span className="text-text-dim">Serial:</span> <span className="font-mono">{ca.serialNumber}</span>
            </span>
            <span>
              <span className="text-text-dim">Fingerprint:</span> <Fingerprint value={ca.fingerprint} />
            </span>
            <span>
              <span className="text-text-dim">Valid:</span> {formatTime(ca.issuedAt)} → {formatTime(ca.expiresAt)}
            </span>
          </div>
          <Notice tone="warn">{LOCAL_CA_DISCLAIMER}</Notice>
        </Card>
      ) : null}

      {/* Certificates --------------------------------------------------- */}
      <Card
        title="My certificates"
        action={<Btn onClick={() => void refresh()} title="Refresh"><RefreshCw size={13} /></Btn>}
      >
        {!loaded ? (
          <Spinner label="Loading certificates…" />
        ) : certificates.length === 0 ? (
          <EmptyState title="No certificates yet" hint="Issue one for a key below — signing certificates authorise signatures, encryption certificates authorise hybrid encryption." />
        ) : (
          <ul className="space-y-1.5">
            {certificates.map((cert) => (
              <li key={cert.id} className="border border-line rounded-md overflow-hidden">
                <button
                  className="w-full flex items-center gap-3 px-3 py-2 bg-panel-raised hover:bg-line/40 text-left text-xs"
                  onClick={() => void openDetail(cert.id)}
                >
                  <BadgeCheck size={14} className={cert.status === "active" ? "text-emerald-400" : "text-text-dim"} />
                  <span className="truncate flex-1">{cert.subject}</span>
                  <Badge tone="info">{cert.purpose}</Badge>
                  <Badge tone="neutral">{cert.source}</Badge>
                  <Badge tone={cert.status === "active" ? "ok" : cert.status === "revoked" ? "bad" : "warn"}>
                    {cert.status}
                  </Badge>
                  <span className="text-text-dim whitespace-nowrap">exp {formatTime(cert.expiresAt)}</span>
                </button>
                {expandedId === cert.id ? (
                  <div className="px-3 py-3 border-t border-line space-y-3 text-xs">
                    {detailBusy && !detail ? <Spinner label="Loading details…" /> : null}
                    {detail && detail.certificate.id === cert.id ? (
                      <>
                        <div className="flex flex-wrap gap-x-6 gap-y-1.5">
                          <span>
                            <span className="text-text-dim">Serial:</span>{" "}
                            <span className="font-mono">{detail.certificate.serialNumber}</span>
                          </span>
                          <span>
                            <span className="text-text-dim">Cert FP:</span>{" "}
                            <Fingerprint value={detail.certificate.fingerprint} />
                          </span>
                          <span>
                            <span className="text-text-dim">Key FP:</span>{" "}
                            <Fingerprint value={detail.certificate.publicKeyFingerprint} />
                          </span>
                          <span>
                            <span className="text-text-dim">Issuer:</span> {detail.certificate.issuer}
                          </span>
                        </div>

                        <div className="bg-panel border border-line rounded-md p-2.5">
                          <p className="text-[10px] uppercase tracking-wide text-text-dim mb-1.5">
                            Validation ({detail.validation.valid ? "passed" : "failed"}): {detail.validation.reason}
                          </p>
                          <Checks
                            checks={[
                              { name: "Chain to issuer", passed: detail.validation.chainValid, detail: detail.validation.chainValid ? "Signature over the TBS bytes verifies." : "Issuer signature does not verify." },
                              { name: "Signature", passed: detail.validation.signatureValid, detail: detail.validation.signatureValid ? "Certificate signature is valid." : "Invalid certificate signature." },
                              { name: "Validity window", passed: !detail.validation.expired && !detail.validation.notYetValid, detail: detail.validation.expired ? "Expired." : detail.validation.notYetValid ? "Not yet valid." : "Currently within its validity period." },
                              { name: "Revocation", passed: !detail.validation.revoked, detail: detail.validation.revoked ? `Revoked: ${detail.validation.revocationReason ?? "no reason given"}` : "Not on the revocation list." },
                              { name: "Trust", passed: detail.validation.trusted, detail: `trustedBy: ${detail.validation.trustedBy ?? "nothing"}` },
                            ]}
                          />
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Btn onClick={() => void revalidate(cert)} loading={detailBusy}>
                            Re-validate
                          </Btn>
                          <Btn onClick={() => void apiDownload(`/api/certificates/${cert.id}/pem`, `${cert.purpose}-${cert.fingerprint.slice(0, 12)}.pem`)}>
                            <Download size={13} /> Download PEM
                          </Btn>
                          <Btn onClick={() => void saveBlob(new Blob([detail.certificate.certificatePem], { type: "application/x-pem-file" }), `${cert.purpose}.pem`)}>
                            Save displayed PEM
                          </Btn>
                          {cert.status === "active" && cert.userId === user?.id ? (
                            <Btn variant="danger" onClick={() => void revoke(cert)}>
                              <Trash2 size={13} /> Revoke
                            </Btn>
                          ) : null}
                          {cert.source !== "local-ca" ? (
                            <Btn
                              onClick={() => void toggleTrust(cert, trusted.some((t) => t.certificateId === cert.id))}
                            >
                              {trusted.some((t) => t.certificateId === cert.id)
                                ? "Remove trust anchor"
                                : "Trust this certificate"}
                            </Btn>
                          ) : null}
                        </div>

                        <div>
                          <p className="text-[10px] uppercase tracking-wide text-text-dim mb-1">Certificate PEM</p>
                          <textarea
                            readOnly
                            value={detail.certificate.certificatePem}
                            className="w-full h-24 bg-panel border border-line rounded-md p-2 font-mono text-[10px] text-text-dim resize-none"
                            onFocus={(e) => e.currentTarget.select()}
                          />
                        </div>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Issue ---------------------------------------------------------- */}
      <Card title="Issue a certificate">
        {certlessKeys.length === 0 ? (
          <EmptyState title="Every local key already has a certificate" hint="Generate another key in Key Management first." />
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="block space-y-1 flex-1 min-w-56">
              <span className="text-xs font-medium text-text-dim">Key without a certificate</span>
              <Select value={issueKey} onChange={(e) => setIssueKey(e.target.value)}>
                <option value="">Choose a key…</option>
                {certlessKeys.map((key) => (
                  <option key={key.id} value={key.id}>
                    {key.label} — {key.keyType} ({key.algorithm})
                  </option>
                ))}
              </Select>
            </label>
            <Btn variant="primary" onClick={() => void issue()} loading={issueBusy} disabled={!issueKey || issueBusy}>
              <BadgeCheck size={14} /> Issue from local CA
            </Btn>
          </div>
        )}
        <p className="text-[11px] text-text-dim mt-2">
          Issued certificates carry the subject <code>cn=…</code> of your account, the key's SPKI, and are signed by
          the CA's RSA-3072 key. Default validity: 365 days.
        </p>
      </Card>

      {/* Import / validate ---------------------------------------------- */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Import an external certificate">
          <textarea
            value={importPem}
            onChange={(e) => setImportPem(e.target.value)}
            placeholder="-----BEGIN CERTIFICATE-----"
            className="w-full h-24 bg-panel-raised border border-line rounded-md p-2 font-mono text-[11px] text-text outline-none focus:border-accent resize-none"
          />
          <div className="mt-2">
            <Btn onClick={() => void importCertificate()} loading={importBusy} disabled={!importPem.trim() || importBusy}>
              Import
            </Btn>
          </div>
          <p className="text-[11px] text-text-dim mt-2">
            Imported certificates are stored but not automatically trusted — add them to your trust anchors explicitly
            if you accept them.
          </p>
        </Card>

        <Card title="Validate a certificate PEM">
          <textarea
            value={validatePem}
            onChange={(e) => setValidatePem(e.target.value)}
            placeholder="Paste any certificate to check it against the local CA and revocation list"
            className="w-full h-24 bg-panel-raised border border-line rounded-md p-2 font-mono text-[11px] text-text outline-none focus:border-accent resize-none"
          />
          <div className="mt-2 flex items-center gap-2">
            <Btn onClick={() => void validateEnteredPem()} loading={validateBusy} disabled={!validatePem.trim() || validateBusy}>
              Validate
            </Btn>
            {pemValidation ? (
              <Badge tone={pemValidation.valid ? "ok" : "bad"}>
                {pemValidation.valid ? "valid" : "invalid"} — {pemValidation.reason}
              </Badge>
            ) : null}
          </div>
        </Card>
      </div>

      {/* Revocations ------------------------------------------------------ */}
      <Card title="Revocation registry">
        {revocations.length === 0 ? (
          <EmptyState title="Nothing has been revoked" />
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-wide text-text-dim text-left">
                <th className="py-1.5 pr-3">Revoked</th>
                <th className="py-1.5 pr-3">Subject</th>
                <th className="py-1.5 pr-3">Serial</th>
                <th className="py-1.5">Reason</th>
              </tr>
            </thead>
            <tbody>
              {revocations.map((entry) => (
                <tr key={entry.id} className="border-t border-line">
                  <td className="py-1.5 pr-3 text-text-dim whitespace-nowrap">{formatTime(entry.revokedAt)}</td>
                  <td className="py-1.5 pr-3">{entry.subject ?? "—"}</td>
                  <td className="py-1.5 pr-3 font-mono text-[10px] text-text-dim">{entry.serialNumber ?? "—"}</td>
                  <td className="py-1.5 text-text-dim">{entry.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Notice tone="info">
        <ShieldAlert size={12} className="inline mr-1" />
        Certificates from this CA prove identity <em>within Framewright Secure Studio</em>. They are not part of the
        public Web PKI: other software will not trust them, and that is by design for an offline local system.
      </Notice>
    </div>
  );
}
