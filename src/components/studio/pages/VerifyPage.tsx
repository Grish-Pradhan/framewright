/**
 * Verify Video — independent double verification of a video + `.fwsig`.
 *
 *  1. LOCAL: re-hash the file you select, check the ECDSA signature and the
 *     certificate's cryptographic properties — nothing is uploaded.
 *  2. SERVER: the same package checked against the PKI state (chain to the
 *     local CA, expiry, revocation, trust anchors) and the replay registry.
 *
 * Both results are shown; a package that verifies in one place but not the
 * other is reported honestly.
 */

import { useEffect, useState } from "react";
import { ShieldCheck, ShieldX } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { apiGet, apiUpload, ApiError } from "../../../lib/security/api";
import { hashFileForSigning, verifySignaturePackage, type SignaturePackageVerification } from "../../../../shared/signatures";
import type { SignatureVerificationResult } from "../../../../shared/types";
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
  formatTime,
} from "../ui";

interface HistoryEntry {
  id: string;
  packageId: string | null;
  videoSha256: string | null;
  result: "valid" | "invalid";
  reason: string | null;
  checkedAt: number;
}

export default function VerifyPage() {
  const user = useAuth((s) => s.user);

  const [video, setVideo] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [local, setLocal] = useState<SignaturePackageVerification | null>(null);
  const [server, setServer] = useState<SignatureVerificationResult | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  async function loadHistory() {
    if (!user) return;
    try {
      const res = await apiGet<{ history: HistoryEntry[] }>("/api/signed-videos/history");
      setHistory(res.history);
    } catch {
      /* history is non-critical */
    }
  }

  useEffect(() => {
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  async function verify() {
    if (!video || !signature) return;
    setBusy(true);
    setError(null);
    setLocal(null);
    setServer(null);
    try {
      // --- 1. Local: re-hash the real file, check the signature ---------
      let pkg;
      try {
        pkg = JSON.parse(await signature.text());
      } catch {
        throw new Error("The signature file is not valid JSON — it is not a Framewright signature package.");
      }
      const actual = await hashFileForSigning(video);
      setLocal(await verifySignaturePackage(pkg, actual));

      // --- 2. Server: PKI + revocation + replay registry ----------------
      const form = new FormData();
      form.append("video", video, video.name);
      form.append("signature", signature, signature.name);
      const res = await apiUpload<{ verification: SignatureVerificationResult }>(
        "/api/signed-videos/verify",
        form
      );
      setServer(res.verification);
      await loadHistory();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const bothOk = local?.ok === true && server?.ok === true;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Verify Video"
        subtitle="Select the video and its .fwsig package. Verification re-computes the hash of the actual file you provide — the package's own claim about the hash is never trusted."
      />

      <Card
        title="Files to verify"
        action={
          <Btn variant="primary" onClick={() => void verify()} disabled={!video || !signature || busy} loading={busy}>
            <ShieldCheck size={14} /> Verify
          </Btn>
        }
      >
        <div className="grid sm:grid-cols-2 gap-3">
          <FilePicker
            label="Video file (as received)"
            accept="video/*,.webm,.mp4,.mov,.mkv"
            file={video}
            onFile={(f) => {
              setVideo(f);
              setLocal(null);
              setServer(null);
            }}
            hint="Any copy of the original file works"
          />
          <FilePicker
            label="Signature package"
            accept=".fwsig,application/json"
            file={signature}
            onFile={(f) => {
              setSignature(f);
              setLocal(null);
              setServer(null);
            }}
            hint="the .fwsig file that accompanied it"
          />
        </div>
        {busy ? (
          <div className="mt-3">
            <Spinner label="Hashing and verifying…" />
          </div>
        ) : null}
        {error ? (
          <div className="mt-3">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
      </Card>

      {(local || server) && (
        <div className={`flex items-center gap-3 px-4 py-3 rounded-md border-l-2 ${bothOk ? "border-l-emerald-400 border border-emerald-500/25 bg-emerald-500/5" : "border-l-red-400 border border-red-500/25 bg-red-500/5"}`}>
          {bothOk ? <ShieldCheck size={18} className="text-emerald-400" /> : <ShieldX size={18} className="text-red-400" />}
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {bothOk
                ? "Both verifications passed"
                : local && !server
                  ? "Valid locally, but rejected by the server's PKI checks"
                  : server && !local
                    ? "Rejected locally — the file does not match the signed hash"
                    : "Verification failed"}
            </p>
            <p className="text-[11px] text-text-dim">
              {bothOk
                ? "The file's hash matches the signed package and the signer's certificate chains to the local CA and is currently valid."
                : (server?.reason ?? local?.reason ?? "See the individual checks below.")}
            </p>
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <Card
          title="In your browser (local)"
          action={
            local ? (
              <Badge tone={local.ok ? "ok" : "bad"}>{local.ok ? "signature valid" : "invalid"}</Badge>
            ) : (
              <Badge tone="neutral">not run</Badge>
            )
          }
        >
          {local ? (
            <div className="space-y-3">
              <Checks checks={local.checks} />
              <div className="text-[11px] text-text-dim space-y-0.5">
                <p>
                  Signer: {local.signerUsername ?? "—"} · signed{" "}
                  {local.signedAt ? formatTime(local.signedAt) : "—"}
                </p>
                <p>
                  Certificate: <Fingerprint value={local.certificateFingerprint ?? ""} />
                </p>
              </div>
            </div>
          ) : (
            <EmptyState title="Not checked yet" hint="Choose both files and press Verify." />
          )}
        </Card>

        <Card
          title="On the server (PKI + revocation)"
          action={
            server ? (
              <Badge tone={server.ok ? "ok" : "bad"}>{server.ok ? "accepted" : "rejected"}</Badge>
            ) : (
              <Badge tone="neutral">not run</Badge>
            )
          }
        >
          {server ? (
            <div className="space-y-3">
              <Checks checks={server.checks} />
              {server.certificate ? (
                <div className="text-[11px] text-text-dim space-y-0.5 border-t border-line pt-2">
                  <p>
                    Certificate status:{" "}
                    <span className={server.certificate.valid ? "text-emerald-400" : "text-red-400"}>
                      {server.certificate.reason}
                    </span>
                  </p>
                  <p>
                    Trust: {server.certificate.trustedBy ?? "untrusted"} · purpose {server.certificate.purpose ?? "—"}
                  </p>
                </div>
              ) : null}
              {server.replay ? (
                <p className="text-[11px] text-text-dim border-t border-line pt-2">
                  Replay registry:{" "}
                  {server.replay.seenBefore
                    ? server.replay.samePayload
                      ? "this exact package was seen before (duplicate delivery — allowed, recorded)"
                      : "package id already used with DIFFERENT content — rejected"
                    : "first time this package id was seen"}
                </p>
              ) : null}
            </div>
          ) : (
            <EmptyState title="Not checked yet" hint="The server check needs the files too." />
          )}
        </Card>
      </div>

      <Card title="Verification history">
        {history.length === 0 ? (
          <EmptyState title="No verifications yet" />
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-wide text-text-dim text-left">
                <th className="py-1.5 pr-3">When</th>
                <th className="py-1.5 pr-3">Result</th>
                <th className="py-1.5 pr-3">Package</th>
                <th className="py-1.5">Reason</th>
              </tr>
            </thead>
            <tbody>
              {history.map((entry) => (
                <tr key={entry.id} className="border-t border-line">
                  <td className="py-1.5 pr-3 text-text-dim whitespace-nowrap">{formatTime(entry.checkedAt)}</td>
                  <td className="py-1.5 pr-3">
                    <Badge tone={entry.result === "valid" ? "ok" : "bad"}>{entry.result}</Badge>
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-[10px] text-text-dim">
                    {entry.packageId ? <Fingerprint value={entry.packageId} bytes={8} /> : "—"}
                  </td>
                  <td className="py-1.5 text-text-dim">{entry.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Notice tone="info">
        Verification answers two questions about a <em>file</em>: has it changed since signing, and who signed it?
        It cannot tell you whether the footage shows a real event, when it was shot, or whether the camera's clock
        was correct.
      </Notice>
    </div>
  );
}
