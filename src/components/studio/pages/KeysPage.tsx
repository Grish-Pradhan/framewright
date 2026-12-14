/**
 * Key Management — generate, back up, restore and delete key pairs.
 *
 * Private keys are created in this browser and stored **non-extractable** in
 * the `framewright-security` IndexedDB (the editor's database is untouched).
 * The server only ever receives public keys, fingerprints and — optionally —
 * a password-encrypted PKCS#8 backup created with PBKDF2-SHA-256 (600k) +
 * AES-256-GCM.
 */

import { useCallback, useEffect, useState } from "react";
import { Download, KeyRound, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { apiDelete, apiDownload, apiGet, apiPost, ApiError, saveBlob } from "../../../lib/security/api";
import {
  deleteVaultKey,
  generateVaultKey,
  importRestoredKey,
  linkServerKey,
  listVaultKeys,
  wipe,
  type VaultKeyRecord,
} from "../../../lib/security/vault";
import {
  createPrivateKeyBackup,
  parsePrivateKeyBackup,
  restorePrivateKeyBackup,
  serializeBackup,
} from "../../../../shared/backup";
import type { KeyPairRecord } from "../../../../shared/types";
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  Fingerprint,
  FilePicker,
  Input,
  Notice,
  PageHeader,
  Select,
  Spinner,
  formatTime,
} from "../ui";

interface MergedKey {
  record: KeyPairRecord;
  vault: VaultKeyRecord | null;
}

export default function KeysPage() {
  const user = useAuth((s) => s.user);

  const [keys, setKeys] = useState<KeyPairRecord[]>([]);
  const [vault, setVault] = useState<VaultKeyRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Generate form
  const [genType, setGenType] = useState<"signing" | "encryption">("signing");
  const [genLabel, setGenLabel] = useState("");
  const [genPassword, setGenPassword] = useState("");
  const [genBusy, setGenBusy] = useState(false);

  // Import-backup form
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);

  // External public key form
  const [externalKey, setExternalKey] = useState("");
  const [externalLabel, setExternalLabel] = useState("");
  const [importBusy, setImportBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const [keyRes, vaultKeys] = await Promise.all([
        apiGet<{ keys: KeyPairRecord[] }>("/api/keys"),
        listVaultKeys(user.id),
      ]);
      setKeys(keyRes.keys);
      setVault(vaultKeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const merged: MergedKey[] = keys.map((record) => ({
    record,
    vault: vault.find((entry) => entry.serverKeyId === record.id) ?? null,
  }));

  async function generate() {
    if (!user) return;
    setGenBusy(true);
    setError(null);
    setNotice(null);
    let pkcs8: Uint8Array | null = null;
    try {
      const label = genLabel.trim() || `${genType} key`;
      const generated = await generateVaultKey(user.id, genType, label);
      pkcs8 = generated.pkcs8;

      // Optional password-protected backup (created while the bytes exist).
      let backupText: string | undefined;
      if (genPassword.length >= 8) {
        const backup = await createPrivateKeyBackup({
          keyType: generated.keyType,
          algorithm: generated.algorithm,
          keyId: generated.vaultId,
          label,
          pkcs8: generated.pkcs8,
          publicKeyBase64: generated.publicKeyBase64,
          keyFingerprint: generated.keyFingerprint,
          password: genPassword,
        });
        backupText = serializeBackup(backup);
        saveBlob(new Blob([backupText], { type: "application/json" }), `${label.replace(/[^\w.-]+/g, "_")}.fwkeybackup.json`);
      }

      const res = await apiPost<{ key: KeyPairRecord }>("/api/keys", {
        keyType: generated.keyType,
        publicKey: generated.publicKeyBase64,
        label,
        source: "generated",
        ...(backupText ? { encryptedBackup: backupText } : {}),
      });
      await linkServerKey(generated.vaultId, res.key.id);

      setNotice(
        `Key registered (fingerprint ${generated.keyFingerprint.slice(0, 16)}…).` +
          (backupText ? " Your encrypted backup is downloading." : " No backup was created — without one this private key can never be exported again.")
      );
      setGenLabel("");
      setGenPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      if (pkcs8) wipe(pkcs8);
      setGenBusy(false);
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
      setNotice(`Restored ${restored.keyType} key "${restored.label}" into this browser's vault.`);
      setBackupFile(null);
      setBackupPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setRestoreBusy(false);
    }
  }

  async function importExternal() {
    if (!user || !externalKey.trim()) return;
    setImportBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiPost("/api/keys/import", {
        keyMaterial: externalKey.trim(),
        label: externalLabel.trim() || undefined,
      });
      setNotice("External public key imported (public material only).");
      setExternalKey("");
      setExternalLabel("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setImportBusy(false);
    }
  }

  async function remove(mergedKey: MergedKey) {
    if (!user) return;
    if (!window.confirm(`Delete "${mergedKey.record.label}"? This cannot be undone.`)) return;
    setError(null);
    try {
      await apiDelete(`/api/keys/${mergedKey.record.id}`);
      if (mergedKey.vault) await deleteVaultKey(mergedKey.vault.vaultId, user.id);
      setNotice("Key deleted.");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Key Management"
        subtitle="Keys are generated by Web Crypto in this browser. The server stores public keys and fingerprints only; private keys stay in the local vault as non-extractable CryptoKey objects — they can sign and decrypt but can never be read out."
      />

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Card title="My key pairs" action={<Btn onClick={() => void refresh()} title="Refresh"><RefreshCw size={13} /></Btn>}>
        {!loaded ? (
          <Spinner label="Loading keys…" />
        ) : merged.length === 0 ? (
          <EmptyState title="No keys yet" hint="Generate a signing key (for signatures) and an encryption key (for hybrid encryption)." />
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-wide text-text-dim text-left">
                <th className="py-1.5 pr-3">Label</th>
                <th className="py-1.5 pr-3">Type</th>
                <th className="py-1.5 pr-3">Algorithm</th>
                <th className="py-1.5 pr-3">Fingerprint</th>
                <th className="py-1.5 pr-3">Vault</th>
                <th className="py-1.5 pr-3">Backup</th>
                <th className="py-1.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {merged.map(({ record, vault: vaultKey }) => (
                <tr key={record.id} className="border-t border-line align-middle">
                  <td className="py-2 pr-3">
                    <p className="truncate max-w-[140px]">{record.label}</p>
                    <p className="text-[10px] text-text-dim">{formatTime(record.createdAt)}</p>
                  </td>
                  <td className="py-2 pr-3">
                    <Badge tone={record.keyType === "signing" ? "info" : "neutral"}>{record.keyType}</Badge>
                  </td>
                  <td className="py-2 pr-3 text-text-dim whitespace-nowrap">{record.algorithm}</td>
                  <td className="py-2 pr-3"><Fingerprint value={record.keyFingerprint} /></td>
                  <td className="py-2 pr-3">
                    {vaultKey ? <Badge tone="ok">present</Badge> : <Badge tone="warn">missing</Badge>}
                  </td>
                  <td className="py-2 pr-3">
                    {record.hasEncryptedBackup ? <Badge tone="ok">stored</Badge> : <Badge tone="neutral">none</Badge>}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <span className="inline-flex gap-1">
                      <Btn
                        title="Export public key (PEM)"
                        onClick={() =>
                          void apiDownload(`/api/keys/${record.id}/export`, `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.pem`)
                        }
                      >
                        <Download size={12} />
                      </Btn>
                      {record.hasEncryptedBackup ? (
                        <Btn
                          title="Download encrypted backup"
                          onClick={() =>
                            void apiDownload(`/api/keys/${record.id}/backup`, `${record.keyType}-${record.keyFingerprint.slice(0, 12)}.fwkeybackup.json`)
                          }
                        >
                          <KeyRound size={12} />
                        </Btn>
                      ) : null}
                      <Btn variant="danger" title="Delete key" onClick={() => void remove({ record, vault: vaultKey })}>
                        <Trash2 size={12} />
                      </Btn>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Generate a key pair">
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-dim">Key type</span>
              <Select value={genType} onChange={(e) => setGenType(e.target.value as "signing" | "encryption")}>
                <option value="signing">Signing — ECDSA P-256 (digital signatures)</option>
                <option value="encryption">Encryption — RSA-OAEP 3072 (hybrid encryption)</option>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-dim">Label</span>
              <Input value={genLabel} onChange={(e) => setGenLabel(e.target.value)} placeholder={`${genType} key`} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-dim">Backup password (optional)</span>
              <Input
                type="password"
                value={genPassword}
                onChange={(e) => setGenPassword(e.target.value)}
                placeholder="Leave blank for no backup"
                autoComplete="new-password"
              />
              <span className="block text-[11px] text-text-dim/80">
                With a password (8+ chars) a PBKDF2+AES-256-GCM encrypted backup file downloads and is stored on the
                server — the only way to move this key to another machine, because vault keys are non-extractable.
              </span>
            </label>
            <Btn variant="primary" onClick={() => void generate()} loading={genBusy} disabled={genBusy}>
              <Plus size={14} /> Generate
            </Btn>
          </div>
        </Card>

        <Card title="Restore from backup">
          <div className="space-y-3">
            <FilePicker
              label="Encrypted backup file (.fwkeybackup.json)"
              accept=".json,application/json"
              file={backupFile}
              onFile={setBackupFile}
              hint="created at generation time or downloaded from the server"
            />
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-dim">Backup password</span>
              <Input
                type="password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>
            <Btn variant="primary" onClick={() => void restore()} loading={restoreBusy} disabled={!backupFile || restoreBusy}>
              <Upload size={14} /> Restore into vault
            </Btn>
            <p className="text-[11px] text-text-dim leading-relaxed">
              The backup is decrypted with PBKDF2-SHA-256 (600,000 iterations) and AES-256-GCM authenticated against
              its canonical header (tampering is detected), then re-imported as a non-extractable key. A wrong password
              or modified file fails closed.
            </p>
          </div>
        </Card>
      </div>

      <Card title="Import an external public key">
        <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
          <div className="space-y-2">
            <Input
              value={externalKey}
              onChange={(e) => setExternalKey(e.target.value)}
              placeholder="base64 SPKI or PEM public key / certificate"
              className="font-mono text-[11px]"
            />
            <Input
              value={externalLabel}
              onChange={(e) => setExternalLabel(e.target.value)}
              placeholder="label (optional)"
            />
          </div>
          <Btn onClick={() => void importExternal()} loading={importBusy} disabled={importBusy || !externalKey.trim()}>
            <Upload size={14} /> Import public key
          </Btn>
        </div>
        <p className="text-[11px] text-text-dim mt-2">
          Imports public material only — there is no path that accepts a private key from the network.
        </p>
      </Card>
    </div>
  );
}
