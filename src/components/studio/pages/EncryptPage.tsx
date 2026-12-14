/**
 * Encrypt Video — hybrid encryption to a chosen recipient.
 *
 * A fresh random AES-256 content key + nonce per package encrypts the file
 * chunk-by-chunk (AES-256-GCM, each chunk authenticated against the canonical
 * manifest); the content key is wrapped with the recipient's RSA-OAEP-3072
 * public key.  The manifest is signed by the sender's ECDSA key so the
 * recipient can authenticate who created it.
 *
 * Honest limitation: RSA-OAEP key wrapping gives confidentiality, **not**
 * forward secrecy — a compromised recipient private key decrypts every
 * package ever addressed to it.  The Secure Channel page implements the
 * forward-secret protocol (ephemeral ECDH + HKDF).
 */

import { useEffect, useMemo, useState } from "react";
import { Download, Lock, ShieldAlert } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { useAppView } from "../../../lib/security/appView";
import { apiDownload, apiGet, apiUpload, ApiError } from "../../../lib/security/api";
import { discoverSigningIdentity, type SigningIdentity } from "../../../lib/security/identity";
import { encryptVideoPackage } from "../../../../shared/encryption";
import { LOCAL_CA_DISCLAIMER } from "../../../../shared/constants";
import type { EncryptedVideoRecord, RecipientInfo } from "../../../../shared/types";
import {
  Badge,
  Btn,
  Card,
  Fingerprint,
  FilePicker,
  Notice,
  PageHeader,
  Select,
  Spinner,
  formatBytes,
} from "../ui";

export default function EncryptPage() {
  const user = useAuth((s) => s.user);
  const setPage = useAppView((s) => s.setPage);

  const [recipients, setRecipients] = useState<RecipientInfo[]>([]);
  const [recipientId, setRecipientId] = useState("");
  const [identity, setIdentity] = useState<SigningIdentity | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressMessage, setProgressMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    record: EncryptedVideoRecord;
    senderAuthenticated: boolean;
    packageId: string;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.all([apiGet<{ recipients: RecipientInfo[]; disclaimer: string }>("/api/recipients"), discoverSigningIdentity(user.id)])
      .then(([rec, ident]) => {
        if (cancelled) return;
        const valid = rec.recipients.filter((entry) => entry.validation.valid);
        setRecipients(valid);
        if (valid.length > 0) setRecipientId(valid[0].user.id);
        setIdentity(ident);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const recipient = useMemo(
    () => recipients.find((entry) => entry.user.id === recipientId) ?? null,
    [recipients, recipientId]
  );

  async function encrypt() {
    if (!user || !file || !recipient || !identity) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { manifest, blob } = await encryptVideoPackage({
        video: file,
        packageId: crypto.randomUUID(),
        sender: {
          userId: user.id,
          username: user.username,
          certificateId: identity.cert.id,
          certificateFingerprint: identity.cert.fingerprint,
          certificatePem: identity.cert.certificatePem,
        },
        recipient: {
          userId: recipient.user.id,
          username: recipient.user.username,
          certificateId: recipient.encryptionCertificate.id,
          certificateFingerprint: recipient.encryptionCertificate.fingerprint,
          certificatePem: recipient.encryptionCertificate.certificatePem,
          keyFingerprint: recipient.encryptionCertificate.publicKeyFingerprint,
        },
        recipientPublicKeySpki: recipient.encryptionCertificate.publicKey,
        senderSigningKey: identity.vault.privateKey,
        filename: file.name,
        onProgress: (p) => setProgressMessage(p.message),
      });

      const form = new FormData();
      form.append("mode", "send");
      form.append("recipientId", recipient.user.id);
      form.append("package", new File([blob], `${file.name}.fwenc`, { type: "application/octet-stream" }));
      const res = await apiUpload<{ encryptedVideo: EncryptedVideoRecord; senderAuthenticated: boolean }>(
        "/api/encrypted-videos",
        form
      );

      setResult({
        record: res.encryptedVideo,
        senderAuthenticated: res.senderAuthenticated,
        packageId: manifest.packageId,
      });
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setProgressMessage(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <PageHeader
        title="Encrypt Video"
        subtitle="Hybrid encryption: a fresh AES-256 key per package (authenticated, chunked), wrapped to the recipient's RSA-OAEP public key and signed by you. Only the recipient's private key — in their browser vault — can open it."
      />

      <Card title="Recipient">
        {!loaded ? (
          <Spinner label="Loading available recipients…" />
        ) : recipients.length === 0 ? (
          <Notice tone="warn">
            No other account currently holds a valid, CA-issued encryption certificate. Create a second identity (or
            run <code>npm run demo:seed</code>) to encrypt to someone.
          </Notice>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-dim">Send to</span>
              <Select value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
                {recipients.map((entry) => (
                  <option key={entry.user.id} value={entry.user.id}>
                    {entry.user.username} — {entry.encryptionCertificate.subject}
                  </option>
                ))}
              </Select>
            </label>
            {recipient ? (
              <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-xs bg-panel-raised border border-line rounded-[10px] px-3 py-2">
                <span>
                  <span className="text-text-dim">Key fingerprint:</span>{" "}
                  <Fingerprint value={recipient.encryptionCertificate.publicKeyFingerprint} />
                </span>
                <span>
                  <span className="text-text-dim">Certificate:</span>{" "}
                  <Fingerprint value={recipient.encryptionCertificate.fingerprint} />
                </span>
                <Badge tone={recipient.validation.trustedBy ? "ok" : "warn"}>
                  trusted by {recipient.validation.trustedBy ?? "nothing"}
                </Badge>
              </div>
            ) : null}
            <Notice tone="warn">{LOCAL_CA_DISCLAIMER}</Notice>
          </div>
        )}
      </Card>

      <Card title="Video file">
        <FilePicker
          label="Choose a video to encrypt"
          accept="video/*,.webm,.mp4,.mov,.mkv"
          file={file}
          onFile={(f) => {
            setFile(f);
            setResult(null);
            setError(null);
          }}
          hint="Large files are streamed in chunks; progress is shown below."
        />
        {file ? (
          <p className="text-[11px] text-text-dim mt-2">
            {file.name} · {formatBytes(file.size)}
          </p>
        ) : null}
      </Card>

      <Card
        title="Encrypt and send"
        action={
          <Btn variant="primary" onClick={() => void encrypt()} disabled={!file || !recipient || !identity || busy} loading={busy}>
            <Lock size={14} /> Encrypt
          </Btn>
        }
      >
        {!identity ? (
          <Notice tone="warn">
            A signing identity is required so the package can be authenticated to the recipient.
            <div className="mt-2">
              <Btn onClick={() => setPage("keys")}>Open Key Management</Btn>
            </div>
          </Notice>
        ) : (
          <p className="text-xs text-text-dim leading-relaxed">
            Sender: <span className="text-text">{identity.cert.subject}</span> — the manifest will carry your ECDSA
            signature so the recipient can verify it came from you.
          </p>
        )}
        {busy && progressMessage ? (
          <div className="mt-3">
            <Spinner label={progressMessage} />
          </div>
        ) : null}
        {error ? (
          <div className="mt-3">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
      </Card>

      {result ? (
        <Card
          title="Result"
          action={<Badge tone={result.senderAuthenticated ? "ok" : "warn"}>{result.senderAuthenticated ? "sender authenticated" : "sender unverified"}</Badge>}
        >
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-x-6 gap-y-1.5">
              <span>
                <span className="text-text-dim">Package:</span> <Fingerprint value={result.packageId} bytes={12} />
              </span>
              <span>
                <span className="text-text-dim">Stored as:</span> {result.record.originalFilename}
              </span>
              <span>
                <span className="text-text-dim">Status:</span> {result.record.status}
              </span>
            </div>
            <div className="flex gap-2">
              <Btn
                onClick={() =>
                  void apiDownload(`/api/encrypted-videos/${result.record.id}/package`, `${result.record.packageId}.fwenc`)
                }
              >
                <Download size={14} /> Download .fwenc
              </Btn>
              <Btn onClick={() => setPage("sharing")}>Sharing options →</Btn>
            </div>
            <Notice tone="info">
              Anyone who intercepts the .fwenc file sees only ciphertext. Forward secrecy is <em>not</em> provided by
              this scheme — use the Secure Channel for forward-secret messaging.
            </Notice>
          </div>
        </Card>
      ) : null}

      <Notice tone="info">
        <ShieldAlert size={12} className="inline mr-1" />
        The recipient's public key is only fetched from validated certificates. If a substituted key ever reached this
        page, the server-side check comparing the wrapped key against the claimed recipient certificate would reject
        the package on upload.
      </Notice>
    </div>
  );
}
