/**
 * Decrypt Video — opens `.fwenc` packages with the private key held in this
 * browser's vault.
 *
 * Every step is authenticated: the package must be addressed to this exact
 * key (fingerprint binding), the sender signature is verified against their
 * certificate, each AES-GCM chunk is authenticated against the manifest, and
 * finally the decrypted plaintext is re-hashed against the manifest — the
 * manifest is never trusted on its own.
 */

import { useEffect, useState } from "react";
import { Download, LockOpen, Trash2 } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { useAppView } from "../../../lib/security/appView";
import { apiDelete, apiDownload, apiGet, apiPost, apiUpload, ApiError } from "../../../lib/security/api";
import { findVaultKeyByFingerprint, type VaultKeyRecord } from "../../../lib/security/vault";
import { decryptVideoPackage, readEncryptedPackage } from "../../../../shared/encryption";
import type { EncryptedVideoRecord } from "../../../../shared/types";
import {
  Badge,
  Btn,
  Card,
  Checks,
  EmptyState,
  Fingerprint,
  FilePicker,
  Notice,
  PageHeader,
  Spinner,
  formatBytes,
  formatTime,
  shortId,
} from "../ui";

interface DecryptOutcome {
  checks: { name: string; passed: boolean; detail: string }[];
  filename: string;
  size: number;
  fromRecordId: string | null;
}

export default function DecryptPage() {
  const user = useAuth((s) => s.user);
  const setPage = useAppView((s) => s.setPage);

  const [received, setReceived] = useState<EncryptedVideoRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<DecryptOutcome | null>(null);

  async function loadReceived() {
    if (!user) return;
    try {
      const res = await apiGet<{ encryptedVideos: EncryptedVideoRecord[] }>("/api/encrypted-videos?side=received");
      setReceived(res.encryptedVideos);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    void loadReceived();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  /** Shared decrypt path for both a downloaded record and a local file. */
  async function decrypt(blob: Blob, sourceRecord: EncryptedVideoRecord | null, saveName?: string) {
    if (!user) return;
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      // 1. Parse the header (public metadata) to learn the recipient key.
      const parsed = await readEncryptedPackage(blob);
      const manifest = parsed.manifest;

      // 2. Find the matching private key in this browser's vault.
      const key: VaultKeyRecord | undefined = await findVaultKeyByFingerprint(
        user.id,
        manifest.recipient.keyFingerprint
      );
      if (!key) {
        throw new Error(
          `No key in this browser's vault matches the package's recipient key (${shortId(
            manifest.recipient.keyFingerprint,
            16
          )}…). Import that key's backup first.`
        );
      }

      // 3. Authenticated decryption (recipient binding + sender signature +
      //    per-chunk GCM tags + plaintext re-hash).
      const result = await decryptVideoPackage({
        packageBlob: blob,
        privateKey: key.privateKey,
        expectedKeyFingerprint: key.keyFingerprint,
        verifySender: true,
        senderCertificatePem: manifest.sender.certificatePem ?? undefined,
      });

      const filename = saveName || manifest.video.filename || "decrypted-video";
      setOutcome({
        checks: result.checks,
        filename,
        size: result.blob.size,
        fromRecordId: sourceRecord?.id ?? null,
      });

      // Save the plaintext to disk.
      const anchor = document.createElement("a");
      const url = URL.createObjectURL(result.blob);
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);

      // 4. Attest decryption to the server (marks the package `decrypted`).
      if (sourceRecord) {
        try {
          await apiPost(`/api/encrypted-videos/${sourceRecord.id}/decrypted`);
        } catch {
          /* attestation is bookkeeping, not security */
        }
        await loadReceived();
      }
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function importOfflinePackage(imported: File) {
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const form = new FormData();
      form.append("mode", "import");
      form.append("package", imported, imported.name);
      await apiUpload("/api/encrypted-videos", form);
      setImportFile(null);
      await loadReceived();
      setError(null);
      setOutcome({
        checks: [
          {
            name: "Offline package imported",
            passed: true,
            detail: "The server accepted it — it is addressed to your certificate and has not been seen before.",
          },
        ],
        filename: imported.name,
        size: imported.size,
        fromRecordId: null,
      });
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await apiDelete(`/api/encrypted-videos/${id}`);
      await loadReceived();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <PageHeader
        title="Decrypt Video"
        subtitle="Opens .fwenc packages with your private key. Decryption refuses packages addressed to a different key, verifies the sender's signature, authenticates every chunk, and re-hashes the plaintext against the manifest before saving anything."
      />

      {/* Received packages --------------------------------------------- */}
      <Card title="My received packages">
        {!loaded ? (
          <Spinner label="Loading…" />
        ) : received.length === 0 ? (
          <EmptyState title="No packages addressed to you yet" hint="Encrypt one from the Encrypt Video page, or import an offline file below." />
        ) : (
          <ul className="space-y-1.5">
            {received.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 bg-panel-raised border border-line rounded-[10px] px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs truncate">
                    {entry.originalFilename}{" "}
                    <span className="text-text-dim">from {entry.senderUsername ?? "unknown"}</span>
                  </p>
                  <p className="text-[11px] text-text-dim">
                    {formatBytes(entry.fileSize)} · {formatTime(entry.createdAt)} · package{" "}
                    <Fingerprint value={entry.packageId} bytes={8} />
                  </p>
                </div>
                <Badge tone={entry.status === "decrypted" ? "ok" : "neutral"}>{entry.status}</Badge>
                <Btn
                  onClick={() => void apiDownload(`/api/encrypted-videos/${entry.id}/package`, `${entry.packageId}.fwenc`)}
                  title="Download the package file"
                >
                  <Download size={13} />
                </Btn>
                <Btn variant="primary" onClick={() => void decryptPackageFromServer(entry)} disabled={busy}>
                  <LockOpen size={13} /> Decrypt
                </Btn>
                <Btn variant="danger" onClick={() => void remove(entry.id)} title="Delete package">
                  <Trash2 size={13} />
                </Btn>
              </li>
            ))}
          </ul>
        )}
        {error ? <div className="mt-3"><Notice tone="bad">{error}</Notice></div> : null}
      </Card>

      {/* Local file ----------------------------------------------------- */}
      <Card
        title="From a file"
        action={
          <div className="flex gap-2">
            <Btn onClick={() => importFile && void importOfflinePackage(importFile)} disabled={!importFile || busy}>
              Import into my list
            </Btn>
            <Btn variant="primary" onClick={() => file && void decrypt(file, null)} disabled={!file || busy} loading={busy}>
              <LockOpen size={14} /> Decrypt file
            </Btn>
          </div>
        }
      >
        <div className="grid sm:grid-cols-2 gap-3">
          <FilePicker
            label="Encrypted package (.fwenc)"
            accept=".fwenc,application/octet-stream"
            file={file}
            onFile={(f) => {
              setFile(f);
              setOutcome(null);
              setError(null);
            }}
            hint="obtained offline or downloaded"
          />
          <FilePicker
            label="Import an offline package"
            accept=".fwenc,application/octet-stream"
            file={importFile}
            onFile={(f) => {
              setImportFile(f);
              setError(null);
            }}
            hint="must be addressed to your certificate"
          />
        </div>
        {busy ? (
          <div className="mt-3">
            <Spinner label="Decrypting…" />
          </div>
        ) : null}
      </Card>

      {/* Result ---------------------------------------------------------- */}
      {outcome ? (
        <Card
          title="Decryption result"
          action={<Badge tone={outcome.checks.every((c) => c.passed) ? "ok" : "bad"}>{outcome.filename}</Badge>}
        >
          <div className="space-y-3">
            <Checks checks={outcome.checks} />
            <p className="text-[11px] text-text-dim">
              Saved as <span className="text-text">{outcome.filename}</span> ({formatBytes(outcome.size)}).
            </p>
          </div>
        </Card>
      ) : null}

      <Notice tone="info">
        Your private key is non-extractable in IndexedDB — it can decrypt but can never be read out or uploaded. If
        you need the key on another machine, restore it from a password-protected backup in Key Management.
      </Notice>

      <div>
        <Btn onClick={() => setPage("sharing")}>See sharing options →</Btn>
      </div>
    </div>
  );

  async function decryptPackageFromServer(entry: EncryptedVideoRecord) {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/encrypted-videos/${entry.id}/package`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`Could not download the package (${res.status}).`);
      const blob = await res.blob();
      await decrypt(blob, entry, entry.originalFilename.replace(/\.fwenc$/i, ""));
    } finally {
      setBusy(false);
    }
  }
}
