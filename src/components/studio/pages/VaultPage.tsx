/**
 * Secure Vault — the premium view over everything valuable this account
 * holds: key pairs, certificates, signed videos and encrypted packages.
 *
 * Every control performs a real operation (downloads, revocation, restore,
 * deletion); nothing here is decorative. The vault is a *presentation layer*
 * over the same endpoints the detailed pages use — it never stores private
 * material itself, and the private keys it shows are non-extractable
 * CryptoKeys in this browser's IndexedDB.
 *
 * Visual identity: gold (the `signal` token) distinguishes the vault from
 * the violet accents used everywhere else in the Studio.
 */

import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Download, RefreshCw, Trash2, Upload } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { useAppView } from "../../../lib/security/appView";
import { apiDelete, apiDownload, apiGet, apiPost, ApiError } from "../../../lib/security/api";
import {
  deleteVaultKey,
  importRestoredKey,
  listVaultKeys,
  type VaultKeyRecord,
} from "../../../lib/security/vault";
import {
  parsePrivateKeyBackup,
  restorePrivateKeyBackup,
} from "../../../../shared/backup";
import type {
  CertificateDetails,
  EncryptedVideoRecord,
  KeyPairRecord,
  SignedVideoRecord,
} from "../../../../shared/types";
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  Fingerprint,
  FilePicker,
  Input,
  Notice,
  Spinner,
  formatBytes,
  formatTime,
} from "../ui";

/* ------------------------------------------------------------ small pieces */

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-2">
      <h2 className="text-sm font-semibold tracking-[-0.005em]">{title}</h2>
      {hint ? <p className="text-[11px] text-text-dim mt-0.5">{hint}</p> : null}
    </div>
  );
}

/* -------------------------------------------------------------- main page */

export default function VaultPage() {
  const user = useAuth((s) => s.user);
  const setPage = useAppView((s) => s.setPage);

  const [keys, setKeys] = useState<KeyPairRecord[]>([]);
  const [vault, setVault] = useState<VaultKeyRecord[]>([]);
  const [certificates, setCertificates] = useState<CertificateDetails[]>([]);
  const [signed, setSigned] = useState<SignedVideoRecord[]>([]);
  const [received, setReceived] = useState<EncryptedVideoRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Restore-from-backup form
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const [keyRes, vaultKeys, certRes, signedRes, recvRes] = await Promise.all([
        apiGet<{ keys: KeyPairRecord[] }>("/api/keys"),
        listVaultKeys(user.id),
        apiGet<{ certificates: CertificateDetails[] }>("/api/certificates"),
        apiGet<{ signedVideos: SignedVideoRecord[] }>("/api/signed-videos"),
        apiGet<{ encryptedVideos: EncryptedVideoRecord[] }>("/api/encrypted-videos?side=received"),
      ]);
      setKeys(keyRes.keys);
      setVault(vaultKeys);
      setCertificates(certRes.certificates);
      setSigned(signedRes.signedVideos);
      setReceived(recvRes.encryptedVideos);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!user || cancelled) return;
      try {
        const [keyRes, vaultKeys, certRes, signedRes, recvRes] = await Promise.all([
          apiGet<{ keys: KeyPairRecord[] }>("/api/keys"),
          listVaultKeys(user.id),
          apiGet<{ certificates: CertificateDetails[] }>("/api/certificates"),
          apiGet<{ signedVideos: SignedVideoRecord[] }>("/api/signed-videos"),
          apiGet<{ encryptedVideos: EncryptedVideoRecord[] }>("/api/encrypted-videos?side=received"),
        ]);
        if (cancelled) return;
        setKeys(keyRes.keys);
        setVault(vaultKeys);
        setCertificates(certRes.certificates);
        setSigned(signedRes.signedVideos);
        setReceived(recvRes.encryptedVideos);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const inVault = (record: KeyPairRecord) => vault.find((entry) => entry.serverKeyId === record.id) ?? null;
  const activeCerts = certificates.filter((cert) => cert.status === "active");
  const backupCount = keys.filter((key) => key.hasEncryptedBackup).length;

  async function removeKey(record: KeyPairRecord) {
    if (!user) return;
    if (!window.confirm(`Delete "${record.label}" from the vault? This cannot be undone.`)) return;
    setError(null);
    try {
      await apiDelete(`/api/keys/${record.id}`);
      const held = inVault(record);
      if (held) await deleteVaultKey(held.vaultId, user.id);
      setNotice("Key removed from the vault.");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    }
  }

  async function restore() {
    if (!user || !backupFile) return;
    setRestoreBusy(true);
    setError(null);
    setNotice(null);
    try {
      const backup = parsePrivateKeyBackup(await backupFile.text());
      const restored = await restorePrivateKeyBackup(backup, backupPassword);
      const res = await apiPost<{ key: KeyPairRecord }>("/api/keys", {
        keyType: restored.keyType,
        publicKey: restored.publicKeyBase64,
        label: restored.label,
        source: "imported",
      });
      await importRestoredKey(user.id, res.key.id, restored);
      setNotice(`Restored "${restored.label}" into this browser's vault.`);
      setBackupFile(null);
      setBackupPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setRestoreBusy(false);
    }
  }

  async function removeSigned(id: string) {
    try {
      await apiDelete(`/api/signed-videos/${id}`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeReceived(id: string) {
    try {
      await apiDelete(`/api/encrypted-videos/${id}`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  /* ------------------------------------------------------------- render */

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      {/* Header ---------------------------------------------------------- */}
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-line">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-[-0.01em]">Secure Vault</h1>
          <p className="text-xs text-text-dim mt-1 leading-relaxed max-w-2xl">
            Keys held in this browser, CA-issued certificates, signed footage and packages addressed to you.
            Private key material is stored as non-extractable CryptoKeys and never leaves this machine.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5 text-[11px] text-text-dim tabular-nums">
            <span><span className="text-text font-medium">{keys.length}</span> key pair{keys.length === 1 ? "" : "s"}</span>
            <span><span className="text-text font-medium">{activeCerts.length}</span> active cert{activeCerts.length === 1 ? "" : "s"}</span>
            <span><span className="text-text font-medium">{backupCount}</span> backup{backupCount === 1 ? "" : "s"}</span>
            <span><span className="text-text font-medium">{signed.length}</span> signed</span>
            <span><span className="text-text font-medium">{received.length}</span> received</span>
          </div>
        </div>
        <Btn onClick={() => void refresh()} title="Refresh the vault" className="shrink-0">
          <RefreshCw size={13} aria-hidden="true" /> Refresh
        </Btn>
      </div>

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {!loaded ? (
        <Card>
          <Spinner label="Opening the vault…" />
        </Card>
      ) : null}

      {/* Key holdings ------------------------------------------------------ */}
      <div>
        <SectionTitle title="Key holdings" hint="Generated in this browser · private material is non-extractable" />
        {loaded && keys.length === 0 ? (
          <Card>
            <EmptyState
              title="The vault is empty"
              hint="Generate a signing and an encryption key in Key Management — they will appear here."
              action={
                <Btn variant="primary" onClick={() => setPage("keys")}>
                  Open Key Management
                </Btn>
              }
            />
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {keys.map((record) => {
              const held = inVault(record);
              const isSigning = record.keyType === "signing";
              return (
                <div key={record.id} className="fw-panel rounded overflow-hidden">
                  <div className="px-3.5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-medium truncate">{record.label}</p>
                          <Badge tone={isSigning ? "info" : "warn"}>{record.keyType}</Badge>
                        </div>
                        <p className="text-[11px] text-text-dim mt-1 fw-mono">{record.algorithm}</p>
                      </div>
                      <span className="text-[11px] text-text-dim tabular-nums shrink-0">
                        {formatTime(record.createdAt)}
                      </span>
                    </div>

                    <div className="mt-2.5">
                      <p className="text-[11px] text-text-dim mb-1">Fingerprint</p>
                      <Fingerprint value={record.keyFingerprint} />
                    </div>

                    <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                      {held ? <Badge tone="ok">in this vault</Badge> : <Badge tone="bad">not in this browser</Badge>}
                      {record.hasEncryptedBackup ? <Badge tone="ok">backed up</Badge> : <Badge tone="neutral">no backup</Badge>}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 px-3 py-2 border-t border-line bg-panel-raised/30">
                    <Btn
                      title="Export public key (PEM)"
                      onClick={() =>
                        void apiDownload(
                          `/api/keys/${record.id}/export`,
                          `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.pem`
                        )
                      }
                    >
                      <Download size={12} aria-hidden="true" /> Public key
                    </Btn>
                    {record.hasEncryptedBackup ? (
                      <Btn
                        title="Download encrypted backup"
                        onClick={() =>
                          void apiDownload(
                            `/api/keys/${record.id}/backup`,
                            `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.fwkeybackup.json`
                          )
                        }
                      >
                        <Download size={12} aria-hidden="true" /> Backup
                      </Btn>
                    ) : null}
                    <span className="flex-1" />
                    <Btn variant="danger" title="Delete key" onClick={() => void removeKey(record)}>
                      <Trash2 size={12} aria-hidden="true" />
                      <span className="sr-only">Delete key</span>
                    </Btn>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Certificates + restore ------------------------------------------- */}
      <div className="grid lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2">
          <SectionTitle title="Certificates" hint="Issued by the local CA · checked on every operation" />
          <Card>
            {certificates.length === 0 ? (
              <EmptyState title="No certificates yet" hint="Issue them for your keys in Certificate Manager." />
            ) : (
              <ul className="divide-y divide-line border border-line rounded-sm">
                {certificates.map((cert) => (
                  <li key={cert.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate">{cert.subject}</p>
                      <p className="text-[11px] text-text-dim mt-0.5">
                        {cert.purpose} · expires {formatTime(cert.expiresAt)}
                      </p>
                    </div>
                    <Badge tone="neutral">{cert.source}</Badge>
                    <Badge tone={cert.status === "active" ? "ok" : cert.status === "revoked" ? "bad" : "warn"}>
                      {cert.status}
                    </Badge>
                    <Btn
                      title="Download PEM"
                      onClick={() =>
                        void apiDownload(
                          `/api/certificates/${cert.id}/pem`,
                          `${cert.purpose}-${cert.fingerprint.slice(0, 12)}.pem`
                        )
                      }
                    >
                      <Download size={12} aria-hidden="true" />
                    </Btn>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              <Btn onClick={() => setPage("certificates")}>
                Manage certificates <ArrowUpRight size={12} aria-hidden="true" />
              </Btn>
            </div>
          </Card>
        </div>

        <div>
          <SectionTitle title="Restore a key" hint="From a password-protected backup" />
          <Card>
            <div className="space-y-3">
              <FilePicker
                label="Backup file"
                accept=".json,application/json"
                file={backupFile}
                onFile={setBackupFile}
                hint=".fwkeybackup.json"
              />
              <Input
                type="password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                placeholder="Backup password"
                autoComplete="current-password"
              />
              <Btn
                variant="primary"
                onClick={() => void restore()}
                loading={restoreBusy}
                disabled={!backupFile || restoreBusy}
                className="w-full"
              >
                <Upload size={13} aria-hidden="true" /> Restore into vault
              </Btn>
              <p className="text-[11px] text-text-dim leading-relaxed">
                PBKDF2-SHA-256 (600k) + AES-256-GCM with an authenticated header — a wrong password or a modified
                file fails closed.
              </p>
            </div>
          </Card>
        </div>
      </div>

      {/* Protected files --------------------------------------------------- */}
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <SectionTitle title="Signed footage" hint="Integrity-protected video records" />
          <Card>
            {signed.length === 0 ? (
              <EmptyState title="Nothing signed yet" hint="Sign a video to store it here." />
            ) : (
              <ul className="divide-y divide-line border border-line rounded-sm">
                {signed.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate">{entry.originalFilename}</p>
                      <p className="text-[11px] text-text-dim mt-0.5">
                        {formatBytes(entry.fileSize)} · {formatTime(entry.signedAt)}
                      </p>
                    </div>
                    <Btn
                      title="Download video"
                      onClick={() => void apiDownload(`/api/signed-videos/${entry.id}/video`, entry.originalFilename)}
                    >
                      <Download size={12} aria-hidden="true" />
                    </Btn>
                    <Btn
                      title="Download signature package"
                      onClick={() =>
                        void apiDownload(`/api/signed-videos/${entry.id}/signature`, `${entry.originalFilename}.fwsig`)
                      }
                    >
                      .fwsig
                    </Btn>
                    <Btn variant="danger" title="Delete record" onClick={() => void removeSigned(entry.id)}>
                      <Trash2 size={12} aria-hidden="true" />
                    </Btn>
                  </li>
                ))}
              </ul>
            )}
            {signed.length > 0 ? (
              <div className="mt-3 flex gap-2">
                <Btn onClick={() => setPage("verify")}>Verify a file</Btn>
                <Btn onClick={() => setPage("sign")}>Sign new</Btn>
              </div>
            ) : null}
          </Card>
        </div>

        <div>
          <SectionTitle title="Packages for you" hint="Encrypted — only your vault key opens them" />
          <Card>
            {received.length === 0 ? (
              <EmptyState title="No packages addressed to you" hint="Ask someone to encrypt a video to your certificate." />
            ) : (
              <ul className="divide-y divide-line border border-line rounded-sm">
                {received.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate">
                        {entry.originalFilename}{" "}
                        <span className="text-text-dim">from {entry.senderUsername ?? "?"}</span>
                      </p>
                      <p className="text-[11px] text-text-dim mt-0.5">
                        {formatBytes(entry.fileSize)} · {entry.status}
                      </p>
                    </div>
                    <Btn
                      title="Download package"
                      onClick={() => void apiDownload(`/api/encrypted-videos/${entry.id}/package`, `${entry.packageId}.fwenc`)}
                    >
                      <Download size={12} aria-hidden="true" />
                    </Btn>
                    <Btn variant="danger" title="Delete package" onClick={() => void removeReceived(entry.id)}>
                      <Trash2 size={12} aria-hidden="true" />
                    </Btn>
                  </li>
                ))}
              </ul>
            )}
            {received.length > 0 ? (
              <div className="mt-3 flex gap-2">
                <Btn variant="primary" onClick={() => setPage("decrypt")}>
                  Decrypt a package
                </Btn>
                <Btn onClick={() => setPage("sharing")}>Sharing</Btn>
              </div>
            ) : null}
          </Card>
        </div>
      </div>

      {/* Footer note -------------------------------------------------------- */}
      <p className="text-[11px] text-text-dim/70 leading-relaxed border-t border-line pt-3">
        The vault is a window onto two stores: public records in the local database (keys, certificates, files) and
        your non-extractable private keys in this browser's <code className="fw-mono">framewright-security</code> IndexedDB.
        Private key bytes never appear in this page, in the database, or in any API response. For generation with a backup
        password, open{" "}
        <button type="button" className="text-accent hover:underline rounded-sm" onClick={() => setPage("keys")}>
          Key Management
        </button>
        .
      </p>
    </div>
  );
}
