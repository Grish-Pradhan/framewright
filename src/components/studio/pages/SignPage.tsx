/**
 * Sign Video — creates a signature package for a real file and stores it
 * after the server independently re-verifies everything.
 *
 * Pipeline (all crypto in this browser):
 *   file → SHA-256 (streamed) → ECDSA P-256 signature over a canonical
 *   payload binding {hash, size, filename, signer identity+certificate
 *   fingerprint, timestamp, nonce} → JSON `.fwsig` package → upload.
 */

import { useEffect, useState } from "react";
import { Download, PenLine, ShieldAlert } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { useAppView } from "../../../lib/security/appView";
import { apiDownload, apiUpload, ApiError } from "../../../lib/security/api";
import { discoverSigningIdentity, type SigningIdentity } from "../../../lib/security/identity";
import { createSignaturePackage, hashFileForSigning } from "../../../../shared/signatures";
import type { SignatureVerificationResult, SignedVideoRecord } from "../../../../shared/types";
import {
  Badge,
  Btn,
  Card,
  Checks,
  Fingerprint,
  FilePicker,
  Notice,
  PageHeader,
  Spinner,
  formatBytes,
} from "../ui";

type Phase = "idle" | "hashing" | "signing" | "uploading" | "done";

export default function SignPage() {
  const user = useAuth((s) => s.user);
  const setPage = useAppView((s) => s.setPage);

  const [identity, setIdentity] = useState<SigningIdentity | null>(null);
  const [identityLoaded, setIdentityLoaded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    record: SignedVideoRecord;
    verification: SignatureVerificationResult;
    sha256: string;
    packageId: string;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    discoverSigningIdentity(user.id)
      .then((found) => {
        if (!cancelled) {
          setIdentity(found);
          setIdentityLoaded(true);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setIdentityLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function sign() {
    if (!user || !file || !identity) return;
    setError(null);
    setResult(null);
    try {
      setPhase("hashing");
      const { sha256, size } = await hashFileForSigning(file);

      setPhase("signing");
      const pkg = await createSignaturePackage({
        packageId: crypto.randomUUID(),
        filename: file.name,
        sha256,
        size,
        signer: {
          userId: user.id,
          username: user.username,
          keyFingerprint: identity.cert.publicKeyFingerprint,
          certificateId: identity.cert.id,
          certificateFingerprint: identity.cert.fingerprint,
          certificateSerial: identity.cert.serialNumber,
          certificateSubject: identity.cert.subject,
          certificatePem: identity.cert.certificatePem,
        },
        signingKey: identity.vault.privateKey,
        context: { purpose: "video-authenticity" },
      });

      setPhase("uploading");
      const form = new FormData();
      form.append("video", file, file.name);
      form.append(
        "signature",
        new File([JSON.stringify(pkg, null, 2)], `${file.name}.fwsig`, {
          type: "application/json",
        })
      );
      const response = await apiUpload<{ signedVideo: SignedVideoRecord; verification: SignatureVerificationResult }>(
        "/api/signed-videos",
        form
      );

      setResult({
        record: response.signedVideo,
        verification: response.verification,
        sha256,
        packageId: pkg.packageId,
      });
      setPhase("done");
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
      setPhase("idle");
    }
  }

  const busy = phase !== "idle" && phase !== "done";
  const phaseLabel: Record<Phase, string> = {
    idle: "",
    hashing: `Hashing ${file?.name ?? "video"}…`,
    signing: "Signing with your ECDSA key…",
    uploading: "Uploading and re-verifying on the server…",
    done: "",
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <PageHeader
        title="Sign Video"
        subtitle="Signs the SHA-256 hash of the file you select with the ECDSA P-256 private key held in this browser's vault, then uploads video + package. The server re-hashes the file, re-checks the signature, the certificate chain, expiry/revocation and the replay registry before storing anything."
      />

      {/* Requirements ------------------------------------------------- */}
      <Card title="Requirements">
        {identityLoaded && !identity ? (
          <Notice tone="warn">
            No usable signing identity yet. You need (1) an active signing certificate and (2) its private key in
            this browser's vault.
            <div className="flex gap-2 mt-2">
              <Btn variant="primary" onClick={() => setPage("keys")}>
                Open Key Management
              </Btn>
              <Btn onClick={() => setPage("certificates")}>Open Certificate Manager</Btn>
            </div>
          </Notice>
        ) : identity ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <span>
              <span className="text-text-dim">Signer:</span> {identity.cert.subject}
            </span>
            <span>
              <span className="text-text-dim">Certificate:</span>{" "}
              <Fingerprint value={identity.cert.fingerprint} />
            </span>
            <span>
              <span className="text-text-dim">Key:</span> <Fingerprint value={identity.cert.publicKeyFingerprint} />
            </span>
            <Badge tone="ok">private key never leaves this browser</Badge>
          </div>
        ) : (
          <Spinner label="Checking your signing identity…" />
        )}
      </Card>

      {/* File ---------------------------------------------------------- */}
      <Card title="Video file">
        <FilePicker
          label="Choose a video to sign"
          accept="video/*,.webm,.mp4,.mov,.mkv"
          file={file}
          onFile={(f) => {
            setFile(f);
            setResult(null);
            setError(null);
          }}
          hint="The file is hashed locally; nothing is uploaded until you press Sign."
        />
      </Card>

      {/* Action -------------------------------------------------------- */}
      <Card
        title="Create signature package"
        action={
          <Btn variant="primary" onClick={() => void sign()} disabled={!file || !identity || busy} loading={busy}>
            <PenLine size={14} /> Sign video
          </Btn>
        }
      >
        <p className="text-xs text-text-dim leading-relaxed">
          The package (.fwsig) records: format/version, package id, file name/size/SHA-256, your identity and
          certificate fingerprint, signing time and a random nonce — all covered by the ECDSA signature.
        </p>
        {busy ? (
          <div className="mt-3">
            <Spinner label={phaseLabel[phase]} />
          </div>
        ) : null}
        {error ? (
          <div className="mt-3">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
      </Card>

      {/* Result -------------------------------------------------------- */}
      {result ? (
        <Card
          title="Result"
          action={
            result.verification.ok ? <Badge tone="ok">verified after signing</Badge> : <Badge tone="bad">rejected</Badge>
          }
        >
          <div className="space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-xs">
              <span>
                <span className="text-text-dim">File:</span> {result.record.originalFilename} (
                {formatBytes(result.record.fileSize)})
              </span>
              <span>
                <span className="text-text-dim">Package:</span> <Fingerprint value={result.packageId} bytes={12} />
              </span>
              <span>
                <span className="text-text-dim">SHA-256:</span> <Fingerprint value={result.sha256} />
              </span>
            </div>

            <div>
              <p className="text-xs font-medium mb-1.5">Server-side verification</p>
              <Checks checks={result.verification.checks} />
            </div>

            {result.verification.ok ? (
              <div className="flex gap-2">
                <Btn onClick={() => void apiDownload(`/api/signed-videos/${result.record.id}/video`, result.record.originalFilename)}>
                  <Download size={14} /> Download video
                </Btn>
                <Btn
                  onClick={() =>
                    void apiDownload(
                      `/api/signed-videos/${result.record.id}/signature`,
                      `${result.record.originalFilename}.fwsig`
                    )
                  }
                >
                  <Download size={14} /> Download .fwsig
                </Btn>
                <Btn onClick={() => setPage("sharing")}>Share both files →</Btn>
              </div>
            ) : (
              <Notice tone="bad">
                The server refused to store this package: {result.verification.reason}
              </Notice>
            )}
          </div>
        </Card>
      ) : null}

      <Notice tone="info">
        <ShieldAlert size={12} className="inline mr-1" />
        A valid signature proves this <em>file</em> was in the signer's possession at signing time and has not changed
        since. It does not prove that the video depicts a real event.
      </Notice>
    </div>
  );
}
