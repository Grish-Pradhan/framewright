/**
 * Secure Vault — holdings, certificates, signed footage, and received packages.
 * Layout matches the reference: stat cards, setup checklist, detail sections.
 */

import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Check, Download, RefreshCw, Trash2, Upload } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { useAppView } from "../../../lib/security/appView";
import { apiDelete, apiDownload, apiGet, apiPost, ApiError } from "../../../lib/security/api";
import { deleteVaultKey, importRestoredKey, listVaultKeys, type VaultKeyRecord } from "../../../lib/security/vault";
import { parsePrivateKeyBackup, restorePrivateKeyBackup } from "../../../../shared/backup";
import type { CertificateDetails, EncryptedVideoRecord, KeyPairRecord, SignedVideoRecord } from "../../../../shared/types";
import { Badge, Btn, Card, EmptyState, FilePicker, Fingerprint, Input, Notice, PageHeader, Spinner, formatBytes, formatTime } from "../ui";

function inVaultRecord(key: KeyPairRecord, vault: VaultKeyRecord[], userId: string | undefined): VaultKeyRecord | undefined {
  if (!userId) return undefined;
  return vault.find((entry) => entry.userId === userId && entry.keyFingerprint === key.keyFingerprint);
}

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

  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) return;
    setError(null);
    try {
      const [k, v, c, s, r] = await Promise.all([
        apiGet<{ keys: KeyPairRecord[] }>("/api/keys"),
        listVaultKeys(user.id).catch(() => [] as VaultKeyRecord[]),
        apiGet<{ certificates: CertificateDetails[] }>("/api/certificates"),
        apiGet<{ signedVideos: SignedVideoRecord[] }>("/api/signed-videos"),
        apiGet<{ encryptedVideos: EncryptedVideoRecord[] }>("/api/encrypted-videos?side=received"),
      ]);
      setKeys(k.keys ?? []);
      setVault(v ?? []);
      setCertificates(c.certificates ?? []);
      setSigned(s.signedVideos ?? []);
      setReceived(r.encryptedVideos ?? []);
      setLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [user]);

  useEffect(() => { void refresh(); }, [refresh]);

  const activeCerts = certificates.filter((cert) => cert.status === "active");
  const backupCount = keys.filter((key) => key.hasEncryptedBackup).length;
  const hasSigning = keys.some((k) => k.keyType === "signing");
  const hasEncryption = keys.some((k) => k.keyType === "encryption");
  const hasCert = certificates.length > 0;
  const setupDone = [hasSigning, hasEncryption, hasCert].filter(Boolean).length;

  async function restore() {
    if (!user || !backupFile) return;
    setRestoreBusy(true);
    setNotice(null);
    setError(null);
    try {
      const backup = parsePrivateKeyBackup(await backupFile.text());
      const restored = await restorePrivateKeyBackup(backup, backupPassword);
      const res = await apiPost<{ key: KeyPairRecord }>("/api/keys", {
        keyType: restored.keyType,
        publicKey: restored.publicKeyBase64,
        label: restored.label || `${backup.label ?? "restored"} (restored)`,
        source: "imported",
      });
      await importRestoredKey(user.id, res.key.id, restored);
      setNotice(`Restored "${restored.label || backup.label || "key"}" into this browser's vault.`);
      setBackupFile(null);
      setBackupPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setRestoreBusy(false);
    }
  }

  async function removeKey(record: KeyPairRecord) {
    if (!confirm(`Delete "${record.label}" from the server record? The local private key (if present) is removed too.`)) return;
    try {
      await apiDelete(`/api/keys/${record.id}`);
      const local = inVaultRecord(record, vault, user?.id);
      if (local && user) await deleteVaultKey(local.vaultId, user.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeSigned(id: string) { await apiDelete(`/api/signed-videos/${id}`).then(refresh).catch((e) => setError(e instanceof Error ? e.message : String(e))); }
  async function removeReceived(id: string) { await apiDelete(`/api/encrypted-videos/${id}`).then(refresh).catch((e) => setError(e instanceof Error ? e.message : String(e))); }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader
        title="Secure Vault"
        subtitle="Keys held in this browser, CA-issued certificates, signed footage and packages addressed to you. Private key material never leaves this machine."
        actions={<Btn onClick={() => void refresh()}><RefreshCw size={14} aria-hidden="true" /> Refresh</Btn>}
      />

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: "Key pairs", value: keys.length, hint: "Held in this browser" },
          { label: "Active certs", value: activeCerts.length, hint: "Issued by the local CA" },
          { label: "Backups", value: backupCount, hint: "Password-protected" },
          { label: "Signed", value: signed.length, hint: "Footage you signed" },
          { label: "Received", value: received.length, hint: "Packages addressed to you" },
        ].map((s) => (
          <div key={s.label} className="rounded-[14px] border border-line bg-panel p-5">
            <p className="text-[14px] text-text-dim">{s.label}</p>
            <p className="mt-2 text-[34px] font-bold tracking-[-0.02em] tabular-nums text-text">{s.value}</p>
            <p className="mt-2 text-[13px] text-text-dim">{s.hint}</p>
          </div>
        ))}
      </div>

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}
      {!loaded ? <Card><Spinner label="Opening the vault…" /></Card> : null}

      {/* Setup checklist */}
      {loaded && setupDone < 3 ? (
        <div className="rounded-[14px] border border-line bg-panel p-6">
          <div className="flex items-start justify-between gap-4 mb-5">
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.01em]">Set up your vault</h2>
              <p className="text-[14px] text-text-dim mt-1">Three steps before you can sign or encrypt footage.</p>
            </div>
            <span className="text-[13px] text-text-dim tabular-nums">{setupDone} of 3 complete</span>
          </div>
          <div className="space-y-3">
            {[
              { done: hasSigning, n: 1, title: "Generate a signing key", body: "Used to sign your footage in Key Management.", action: () => setPage("keys"), actionLabel: "Open Key Management" },
              { done: hasEncryption, n: 2, title: "Generate an encryption key", body: "Lets you receive encrypted packages addressed to you.", action: () => setPage("keys"), actionLabel: "Open Key Management" },
              { done: hasCert, n: 3, title: "Issue a certificate", body: "Issue one from the local CA in Certificate Manager.", action: () => setPage("certificates"), actionLabel: "Open Certificate Manager" },
            ].map((step) => (
              <div key={step.n} className="flex items-start gap-4 py-3 border-t border-line first:border-t-0">
                <span className={`mt-0.5 w-6 h-6 rounded-full flex items-center justify-center text-[12px] font-semibold shrink-0 ${step.done ? "bg-ok/15 text-ok" : "bg-panel-raised text-text-dim border border-line"}`}>
                  {step.done ? <Check size={13} aria-hidden="true" /> : step.n}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-[15px] font-medium ${step.done ? "text-text-dim line-through decoration-line-strong" : "text-text"}`}>{step.title}</p>
                  <p className="text-[13px] text-text-dim mt-0.5">{step.body}</p>
                </div>
                {!step.done ? <Btn onClick={step.action}>{step.actionLabel}</Btn> : <span className="text-[13px] text-ok">Done</span>}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Key holdings */}
      <div>
        <div className="mb-3">
          <h2 className="text-[20px] font-semibold tracking-[-0.01em]">Key holdings</h2>
          <p className="text-[14px] text-text-dim mt-1">Generated in this browser · private material is non-extractable.</p>
        </div>
        {loaded && keys.length === 0 ? (
          <Card>
            <EmptyState title="No keys yet" hint="Generate a signing and an encryption key in Key Management." action={<Btn variant="primary" onClick={() => setPage("keys")}>Open Key Management</Btn>} />
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {keys.map((record) => {
              const held = inVaultRecord(record, vault, user?.id);
              const isSigning = record.keyType === "signing";
              return (
                <div key={record.id} className="rounded-[14px] border border-line bg-panel overflow-hidden">
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-[16px] font-semibold truncate">{record.label}</p>
                          <Badge tone={isSigning ? "info" : "warn"}>{record.keyType}</Badge>
                        </div>
                        <p className="text-[13px] text-text-dim mt-1 fw-mono">{record.algorithm}</p>
                      </div>
                      <span className="text-[12px] text-text-dim tabular-nums shrink-0">{formatTime(record.createdAt)}</span>
                    </div>
                    <div className="mt-4">
                      <p className="text-[12px] text-text-dim mb-1.5">Fingerprint</p>
                      <Fingerprint value={record.keyFingerprint} />
                    </div>
                    <div className="flex items-center gap-2 mt-4 flex-wrap">
                      {held ? <Badge tone="ok">in this vault</Badge> : <Badge tone="bad">not in this browser</Badge>}
                      {record.hasEncryptedBackup ? <Badge tone="ok">backed up</Badge> : <Badge tone="neutral">no backup</Badge>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 px-5 py-3 border-t border-line bg-panel-raised/20">
                    <Btn onClick={() => void apiDownload(`/api/keys/${record.id}/export`, `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.pem`)}><Download size={13} aria-hidden="true" /> Public key</Btn>
                    {record.hasEncryptedBackup ? <Btn onClick={() => void apiDownload(`/api/keys/${record.id}/backup`, `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.fwkeybackup.json`)}><Download size={13} aria-hidden="true" /> Backup</Btn> : null}
                    <span className="flex-1" />
                    <Btn variant="danger" onClick={() => void removeKey(record)}><Trash2 size={13} aria-hidden="true" /></Btn>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Certificates + Restore */}
      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2">
          <div className="mb-3"><h2 className="text-[20px] font-semibold tracking-[-0.01em]">Certificates</h2><p className="text-[14px] text-text-dim mt-1">Issued by the local CA · checked on every operation.</p></div>
          <Card>
            {certificates.length === 0 ? (
              <EmptyState title="No certificates yet" hint="Issue them for your keys in Certificate Manager." />
            ) : (
              <ul className="divide-y divide-line border border-line rounded-[10px] overflow-hidden">
                {certificates.map((cert) => (
                  <li key={cert.id} className="flex items-center gap-4 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] truncate">{cert.subject}</p>
                      <p className="text-[12px] text-text-dim mt-0.5">{cert.purpose} · expires {formatTime(cert.expiresAt)}</p>
                    </div>
                    <Badge tone="neutral">{cert.source}</Badge>
                    <Badge tone={cert.status === "active" ? "ok" : cert.status === "revoked" ? "bad" : "warn"}>{cert.status}</Badge>
                    <Btn onClick={() => void apiDownload(`/api/certificates/${cert.id}/pem`, `${cert.purpose}-${cert.fingerprint.slice(0, 12)}.pem`)}><Download size={13} aria-hidden="true" /></Btn>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4"><Btn onClick={() => setPage("certificates")}>Manage certificates <ArrowUpRight size={13} aria-hidden="true" /></Btn></div>
          </Card>
        </div>
        <div>
          <div className="mb-3"><h2 className="text-[20px] font-semibold tracking-[-0.01em]">Restore a key</h2><p className="text-[14px] text-text-dim mt-1">From a password-protected backup.</p></div>
          <Card>
            <div className="space-y-4">
              <FilePicker label="Backup file" accept=".json,application/json" file={backupFile} onFile={setBackupFile} hint=".fwkeybackup.json" />
              <Input type="password" value={backupPassword} onChange={(e) => setBackupPassword(e.target.value)} placeholder="Backup password" autoComplete="current-password" />
              <Btn variant="primary" onClick={() => void restore()} loading={restoreBusy} disabled={!backupFile || restoreBusy} className="w-full"><Upload size={14} aria-hidden="true" /> Restore into vault</Btn>
              <p className="text-[12px] text-text-dim leading-relaxed">PBKDF2-SHA-256 (600k) + AES-256-GCM with an authenticated header. Wrong password or tampering fails closed.</p>
            </div>
          </Card>
        </div>
      </div>

      {/* Signed / Received */}
      <div className="grid md:grid-cols-2 gap-5">
        <div>
          <div className="mb-3"><h2 className="text-[20px] font-semibold tracking-[-0.01em]">Signed footage</h2><p className="text-[14px] text-text-dim mt-1">Integrity-protected video records.</p></div>
          <Card>
            {signed.length === 0 ? <EmptyState title="Nothing signed yet" hint="Sign a video to store it here." /> : (
              <ul className="divide-y divide-line border border-line rounded-[10px] overflow-hidden">
                {signed.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1"><p className="text-[14px] truncate">{entry.originalFilename}</p><p className="text-[12px] text-text-dim mt-0.5">{formatBytes(entry.fileSize)} · {formatTime(entry.signedAt)}</p></div>
                    <Btn onClick={() => void apiDownload(`/api/signed-videos/${entry.id}/video`, entry.originalFilename)}><Download size={13} aria-hidden="true" /></Btn>
                    <Btn onClick={() => void apiDownload(`/api/signed-videos/${entry.id}/signature`, `${entry.originalFilename}.fwsig`)}>.fwsig</Btn>
                    <Btn variant="danger" onClick={() => void removeSigned(entry.id)}><Trash2 size={13} aria-hidden="true" /></Btn>
                  </li>
                ))}
              </ul>
            )}
            {signed.length > 0 ? <div className="mt-4 flex gap-2"><Btn onClick={() => setPage("verify")}>Verify a file</Btn><Btn onClick={() => setPage("sign")}>Sign new</Btn></div> : null}
          </Card>
        </div>
        <div>
          <div className="mb-3"><h2 className="text-[20px] font-semibold tracking-[-0.01em]">Packages for you</h2><p className="text-[14px] text-text-dim mt-1">Encrypted — only your vault key opens them.</p></div>
          <Card>
            {received.length === 0 ? <EmptyState title="No packages addressed to you" hint="Ask someone to encrypt a video to your certificate." /> : (
              <ul className="divide-y divide-line border border-line rounded-[10px] overflow-hidden">
                {received.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1"><p className="text-[14px] truncate">{entry.originalFilename} <span className="text-text-dim">from {entry.senderUsername ?? "?"}</span></p><p className="text-[12px] text-text-dim mt-0.5">{formatBytes(entry.fileSize)} · {entry.status}</p></div>
                    <Btn onClick={() => void apiDownload(`/api/encrypted-videos/${entry.id}/package`, `${entry.packageId}.fwenc`)}><Download size={13} aria-hidden="true" /></Btn>
                    <Btn variant="danger" onClick={() => void removeReceived(entry.id)}><Trash2 size={13} aria-hidden="true" /></Btn>
                  </li>
                ))}
              </ul>
            )}
            {received.length > 0 ? <div className="mt-4 flex gap-2"><Btn variant="primary" onClick={() => setPage("decrypt")}>Decrypt a package</Btn><Btn onClick={() => setPage("sharing")}>Sharing</Btn></div> : null}
          </Card>
        </div>
      </div>

      <p className="text-[12px] text-text-dim/70 leading-relaxed border-t border-line pt-4">
        Public records live in the local database; your private keys live in this browser's <code className="fw-mono">framewright-security</code> IndexedDB as non-extractable CryptoKeys. Private key bytes never appear in the UI, database, or API.
      </p>
    </div>
  );
}
