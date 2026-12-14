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
import {
  ArrowUpRight,
  BadgeCheck,
  Clock,
  Download,
  FileCheck2,
  FileVideo,
  Gem,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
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

/* ------------------------------------------------------------- vault dial */

/** Decorative vault-door dial — concentric rings, bolts, slow-rotating dial. */
function VaultDial() {
  const bolts = Array.from({ length: 8 }, (_, i) => {
    const angle = (i * 45 * Math.PI) / 180;
    return { x: 50 + 41 * Math.cos(angle), y: 50 + 41 * Math.sin(angle) };
  });
  return (
    <div className="relative w-24 h-24 shrink-0 drop-shadow-[0_0_18px_rgba(245,184,75,0.25)]">
      <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
        <circle cx="50" cy="50" r="47" fill="none" stroke="#f5b84b" strokeOpacity="0.22" strokeWidth="1.5" />
        {bolts.map((bolt, i) => (
          <circle key={i} cx={bolt.x} cy={bolt.y} r="2.4" fill="#f5b84b" fillOpacity="0.55" />
        ))}
        <circle
          cx="50"
          cy="50"
          r="34"
          fill="none"
          stroke="#f5b84b"
          strokeOpacity="0.55"
          strokeWidth="2"
          strokeDasharray="5 9"
          className="[transform-box:fill-box] [transform-origin:center] animate-spin [animation-duration:28s]"
        />
        <circle cx="50" cy="50" r="24" fill="#191b23" stroke="#f5b84b" strokeOpacity="0.4" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="17" fill="none" stroke="#f5b84b" strokeOpacity="0.2" strokeWidth="1" />
        {[0, 60, 120].map((deg) => {
          const rad = (deg * Math.PI) / 180;
          return (
            <line
              key={deg}
              x1={50 + 16 * Math.cos(rad)}
              y1={50 + 16 * Math.sin(rad)}
              x2={50 - 16 * Math.cos(rad)}
              y2={50 - 16 * Math.sin(rad)}
              stroke="#f5b84b"
              strokeOpacity="0.4"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          );
        })}
      </svg>
      <Lock size={20} className="absolute inset-0 m-auto text-signal" />
    </div>
  );
}

/* ------------------------------------------------------------ small pieces */

function SectionTitle({ icon: Icon, title, hint }: { icon: typeof Gem; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="w-6 h-6 rounded-md bg-signal/10 border border-signal/30 flex items-center justify-center">
        <Icon size={13} className="text-signal" />
      </span>
      <div>
        <h2 className="text-sm font-display font-semibold leading-none">{title}</h2>
        {hint ? <p className="text-[10px] text-text-dim mt-1">{hint}</p> : null}
      </div>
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
    <div className="max-w-4xl space-y-4">
      {/* Hero ------------------------------------------------------------ */}
      <div
        className="relative overflow-hidden rounded-xl border border-signal/25 px-5 py-5"
        style={{
          background:
            "radial-gradient(120% 160% at 88% -30%, rgba(245,184,75,0.22) 0%, rgba(245,184,75,0.05) 40%, transparent 65%), linear-gradient(135deg, #191b23 0%, #111218 70%)",
        }}
      >
        <div className="flex items-center gap-5">
          <VaultDial />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="font-display text-xl font-semibold tracking-tight">Secure Vault</h1>
              <Badge tone="warn">
                <Gem size={11} /> holdings
              </Badge>
            </div>
            <p className="text-xs text-text-dim mt-1 leading-relaxed max-w-xl">
              Everything this account protects: key pairs held as non-extractable CryptoKeys in this browser,
              CA-issued certificates, signed footage and packages addressed to you.
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              <Badge tone="info">{keys.length} key{keys.length === 1 ? "" : "s"}</Badge>
              <Badge tone="ok">{activeCerts.length} active cert{activeCerts.length === 1 ? "" : "s"}</Badge>
              <Badge tone="neutral">{backupCount} backup{backupCount === 1 ? "" : "s"}</Badge>
              <Badge tone="neutral">{signed.length} signed</Badge>
              <Badge tone="neutral">{received.length} received</Badge>
            </div>
          </div>
          <Btn onClick={() => void refresh()} title="Refresh the vault" className="shrink-0">
            <RefreshCw size={13} /> Refresh
          </Btn>
        </div>
        {/* corner accent */}
        <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-signal/10 blur-2xl pointer-events-none" />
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
        <SectionTitle icon={KeyRound} title="Key holdings" hint="Generated in this browser · private material is non-extractable" />
        {loaded && keys.length === 0 ? (
          <Card>
            <EmptyState
              title="The vault is empty"
              hint="Generate a signing and an encryption key in Key Management — they will appear here."
            />
            <div className="mt-2 flex justify-center">
              <Btn variant="primary" onClick={() => setPage("keys")}>
                Open Key Management
              </Btn>
            </div>
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {keys.map((record) => {
              const held = inVault(record);
              const isSigning = record.keyType === "signing";
              return (
                <div
                  key={record.id}
                  className="group rounded-xl border border-line bg-panel overflow-hidden transition-colors hover:border-signal/40"
                >
                  <div className="flex items-start gap-3 px-4 pt-3.5">
                    <span
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                        isSigning
                          ? "bg-accent/10 border-accent/30 text-accent"
                          : "bg-signal/10 border-signal/30 text-signal"
                      }`}
                    >
                      {isSigning ? <ShieldCheck size={17} /> : <Lock size={17} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium truncate">{record.label}</p>
                        <Badge tone={isSigning ? "info" : "warn"}>{record.keyType}</Badge>
                      </div>
                      <p className="text-[11px] text-text-dim mt-0.5 font-mono">{record.algorithm}</p>
                    </div>
                  </div>
                  <div className="px-4 pt-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-text-dim/70">
                      Fingerprint
                    </div>
                    <Fingerprint value={record.keyFingerprint} />
                  </div>
                  <div className="flex items-center gap-1.5 px-4 pt-2.5 flex-wrap">
                    {held ? (
                      <Badge tone="ok">
                        <ShieldCheck size={11} /> in this vault
                      </Badge>
                    ) : (
                      <Badge tone="bad">not in this browser</Badge>
                    )}
                    {record.hasEncryptedBackup ? (
                      <Badge tone="ok">backed up</Badge>
                    ) : (
                      <Badge tone="neutral">no backup</Badge>
                    )}
                    <span className="text-[10px] text-text-dim/70 ml-auto">
                      <Clock size={10} className="inline -mt-0.5 mr-1" />
                      {formatTime(record.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 px-4 py-3 mt-2 border-t border-line bg-panel-raised/50">
                    <Btn
                      title="Export public key (PEM)"
                      onClick={() =>
                        void apiDownload(
                          `/api/keys/${record.id}/export`,
                          `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.pem`
                        )
                      }
                    >
                      <Download size={12} /> Public key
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
                        <Download size={12} /> Backup
                      </Btn>
                    ) : null}
                    <span className="flex-1" />
                    <Btn variant="danger" title="Delete key" onClick={() => void removeKey(record)}>
                      <Trash2 size={12} />
                    </Btn>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Certificates + restore ------------------------------------------- */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <SectionTitle icon={BadgeCheck} title="Certificates" hint="Issued by the local CA · checked on every operation" />
          <Card>
            {certificates.length === 0 ? (
              <EmptyState title="No certificates yet" hint="Issue them for your keys in Certificate Manager." />
            ) : (
              <ul className="space-y-1.5">
                {certificates.map((cert) => (
                  <li
                    key={cert.id}
                    className="flex items-center gap-3 bg-panel-raised border border-line rounded-lg px-3 py-2"
                  >
                    <BadgeCheck
                      size={15}
                      className={cert.status === "active" ? "text-emerald-400 shrink-0" : "text-text-dim shrink-0"}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate">{cert.subject}</p>
                      <p className="text-[10px] text-text-dim">
                        {cert.purpose} · expires {formatTime(cert.expiresAt)}
                      </p>
                    </div>
                    <Badge tone="info">{cert.source}</Badge>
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
                      <Download size={12} />
                    </Btn>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              <Btn onClick={() => setPage("certificates")}>
                Manage certificates <ArrowUpRight size={12} />
              </Btn>
            </div>
          </Card>
        </div>

        <div>
          <SectionTitle icon={Upload} title="Restore a key" hint="From a password-protected backup" />
          <Card className="h-full">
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
                <Upload size={13} /> Restore into vault
              </Btn>
              <p className="text-[10px] text-text-dim leading-relaxed">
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
          <SectionTitle icon={FileCheck2} title="Signed footage" hint="Integrity-protected video records" />
          <Card>
            {signed.length === 0 ? (
              <EmptyState title="Nothing signed yet" hint="Sign a video to store it here." />
            ) : (
              <ul className="space-y-1.5">
                {signed.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2.5 bg-panel-raised border border-line rounded-lg px-3 py-2">
                    <FileVideo size={14} className="text-accent shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate">{entry.originalFilename}</p>
                      <p className="text-[10px] text-text-dim">
                        {formatBytes(entry.fileSize)} · {formatTime(entry.signedAt)}
                      </p>
                    </div>
                    <Btn
                      title="Download video"
                      onClick={() =>
                        void apiDownload(`/api/signed-videos/${entry.id}/video`, entry.originalFilename)
                      }
                    >
                      <Download size={12} />
                    </Btn>
                    <Btn
                      title="Download signature package"
                      onClick={() =>
                        void apiDownload(
                          `/api/signed-videos/${entry.id}/signature`,
                          `${entry.originalFilename}.fwsig`
                        )
                      }
                    >
                      .fwsig
                    </Btn>
                    <Btn variant="danger" title="Delete record" onClick={() => void removeSigned(entry.id)}>
                      <Trash2 size={12} />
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
          <SectionTitle icon={Lock} title="Packages for you" hint="Encrypted — only your vault key opens them" />
          <Card>
            {received.length === 0 ? (
              <EmptyState title="No packages addressed to you" hint="Ask someone to encrypt a video to your certificate." />
            ) : (
              <ul className="space-y-1.5">
                {received.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2.5 bg-panel-raised border border-line rounded-lg px-3 py-2">
                    <Gem size={14} className="text-signal shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs truncate">
                        {entry.originalFilename} <span className="text-text-dim">from {entry.senderUsername ?? "?"}</span>
                      </p>
                      <p className="text-[10px] text-text-dim">
                        {formatBytes(entry.fileSize)} · {entry.status}
                      </p>
                    </div>
                    <Btn
                      title="Download package"
                      onClick={() =>
                        void apiDownload(`/api/encrypted-videos/${entry.id}/package`, `${entry.packageId}.fwenc`)
                      }
                    >
                      <Download size={12} />
                    </Btn>
                    <Btn variant="danger" title="Delete package" onClick={() => void removeReceived(entry.id)}>
                      <Trash2 size={12} />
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
      <p className="text-[11px] text-text-dim/80 leading-relaxed border-t border-line pt-3">
        The vault is a window onto two stores: public records in the local database (keys, certificates, files) and
        your non-extractable private keys in this browser's <code>framewright-security</code> IndexedDB. Private key
        bytes never appear in this page, in the database, or in any API response. For generation with a backup
        password, open{" "}
        <button className="text-signal hover:underline" onClick={() => setPage("keys")}>
          Key Management
        </button>
        .
      </p>
    </div>
  );
}
