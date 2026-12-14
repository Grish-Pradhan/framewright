import { useState } from "react";
import { X, Download, Loader2, Film, Gauge, FileVideo, Sparkles, ShieldCheck } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { exportVideo, type ExportProgress } from "../../lib/exportEngine";
import type { ExportFormat, ExportOptions, ExportQuality, ExportResolution } from "../../types";
import { useAuth } from "../../lib/security/authStore";
import { discoverSigningIdentity } from "../../lib/security/identity";
import { apiUpload, saveBlob } from "../../lib/security/api";
import { createSignaturePackage } from "../../../shared/signatures";
import { sha256Blob } from "../../../shared/hashes";
import type { SignatureVerificationResult } from "../../../shared/types";

const RESOLUTIONS: ExportResolution[] = ["480p", "720p", "1080p", "1440p", "4k"];
const FPS_OPTIONS: (24 | 30 | 60)[] = [24, 30, 60];
const FORMATS: ExportFormat[] = ["mp4", "webm"];
const QUALITIES: ExportQuality[] = ["low", "medium", "high", "custom"];

export default function ExportDialog() {
  const open = useEditorStore((s) => s.exportOpen);
  const setOpen = useEditorStore((s) => s.setExportOpen);
  const project = useEditorStore((s) => s.project);
  const setIsExporting = useEditorStore((s) => s.setIsExporting);
  const setPlaying = useEditorStore((s) => s.setPlaying);

  const [options, setOptions] = useState<ExportOptions>({ resolution: "1080p", fps: 30, format: "mp4", quality: "high" });
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultName, setResultName] = useState("");

  // "Sign & Secure" — optionally sign the exported file with the Secure
  // Studio key (the private key never leaves the browser vault).
  const authStatus = useAuth((s) => s.status);
  const authUser = useAuth((s) => s.user);
  const [signExport, setSignExport] = useState(false);
  const [signedPackage, setSignedPackage] = useState<{ text: string; sha256: string } | null>(null);
  const [signMessage, setSignMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<{ ok: boolean; reason: string } | null>(null);
  const [exportedBlob, setExportedBlob] = useState<Blob | null>(null);

  if (!open || !project) return null;

  async function handleExport() {
    setPlaying(false);
    setIsExporting(true);
    setResultUrl(null);
    setSignedPackage(null);
    setSignMessage(null);
    setUploadResult(null);
    setExportedBlob(null);
    setProgress({ phase: "preparing", progress: 0, message: "Preparing export…" });
    try {
      const blob = await exportVideo(project!, options, setProgress);
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const url = URL.createObjectURL(blob);
      setResultUrl(url);
      setExportedBlob(blob);
      setResultName(`${project!.name.replace(/[^a-z0-9-_]+/gi, "_")}.${ext}`);

      // --- optional: sign the finished file -----------------------------
      if (signExport && authUser) {
        try {
          setSignMessage("Hashing and signing the exported file…");
          const identity = await discoverSigningIdentity(authUser.id);
          if (!identity) {
            setSignMessage(
              "Export finished, but no signing identity is available (needs an active certificate + key in this browser)."
            );
          } else {
            const { sha256, size } = await sha256Blob(blob);
            const pkg = await createSignaturePackage({
              packageId: crypto.randomUUID(),
              filename: `${project!.name}.${ext}`,
              sha256,
              size,
              signer: {
                userId: authUser.id,
                username: authUser.username,
                keyFingerprint: identity.cert.publicKeyFingerprint,
                certificateId: identity.cert.id,
                certificateFingerprint: identity.cert.fingerprint,
                certificateSerial: identity.cert.serialNumber,
                certificateSubject: identity.cert.subject,
                certificatePem: identity.cert.certificatePem,
              },
              signingKey: identity.vault.privateKey,
              context: { purpose: "video-authenticity", projectName: project!.name, projectId: project!.id },
            });
            setSignedPackage({ text: JSON.stringify(pkg, null, 2), sha256 });
            setSignMessage(null);
          }
        } catch (err) {
          setSignMessage(`Signing failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      setProgress({ phase: "error", progress: 0, message: err instanceof Error ? err.message : "Export failed unexpectedly." });
    } finally {
      setIsExporting(false);
    }
  }

  /** Uploads the exported video + its signature package to the local vault of records. */
  async function handleUploadSigned() {
    if (!exportedBlob || !signedPackage) return;
    setUploading(true);
    setUploadResult(null);
    try {
      const form = new FormData();
      form.append("video", new File([exportedBlob], resultName, { type: exportedBlob.type || "application/octet-stream" }), resultName);
      form.append("signature", new File([signedPackage.text], `${resultName}.fwsig`, { type: "application/json" }));
      const res = await apiUpload<{ verification: SignatureVerificationResult }>("/api/signed-videos", form);
      setUploadResult(
        res.verification.ok
          ? { ok: true, reason: "Stored — the server re-hashed the file and accepted the signature." }
          : { ok: false, reason: res.verification.reason }
      );
    } catch (err) {
      setUploadResult({ ok: false, reason: err instanceof Error ? err.message : String(err) });
    } finally {
      setUploading(false);
    }
  }

  function downloadSignature() {
    if (!signedPackage) return;
    saveBlob(new Blob([signedPackage.text], { type: "application/json" }), `${resultName}.fwsig`);
  }

  function handleClose() {
    if (progress && progress.phase !== "done" && progress.phase !== "error" && progress.progress > 0 && progress.progress < 1) return;
    setOpen(false);
    setProgress(null);
    setResultUrl(null);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center fw-fade-in">
      <div className="w-[440px] max-h-[calc(100vh-32px)] fw-panel bg-panel rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line bg-panel/95">
          <div>
            <h2 className="text-sm font-semibold font-display">Export video</h2>
            <p className="text-[10px] text-text-dim mt-0.5">Choose a delivery format for your finished edit</p>
          </div>
          <button onClick={handleClose} className="p-1 rounded hover:bg-panel-raised text-text-dim hover:text-text">
            <X size={16} />
          </button>
        </div>

        {!progress && (
          <div className="p-5 space-y-4 overflow-y-auto">
            <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-line bg-canvas/50 p-2">
              <SummaryItem icon={<Film size={13} />} label="Canvas" value={project.settings.aspectRatio} />
              <SummaryItem icon={<Gauge size={13} />} label="Frame rate" value={`${options.fps} fps`} />
              <SummaryItem icon={<FileVideo size={13} />} label="Format" value={options.format.toUpperCase()} />
              <SummaryItem icon={<Sparkles size={13} />} label="Quality" value={options.quality} />
            </div>
            <OptionGroup label="Resolution">
              {RESOLUTIONS.map((r) => (
                <OptionButton key={r} active={options.resolution === r} onClick={() => setOptions((o) => ({ ...o, resolution: r }))}>
                  {r}
                </OptionButton>
              ))}
            </OptionGroup>
            <OptionGroup label="Frame rate">
              {FPS_OPTIONS.map((f) => (
                <OptionButton key={f} active={options.fps === f} onClick={() => setOptions((o) => ({ ...o, fps: f }))}>
                  {f} fps
                </OptionButton>
              ))}
            </OptionGroup>
            <OptionGroup label="Format">
              {FORMATS.map((f) => (
                <OptionButton key={f} active={options.format === f} onClick={() => setOptions((o) => ({ ...o, format: f }))}>
                  {f.toUpperCase()}
                </OptionButton>
              ))}
            </OptionGroup>
            <OptionGroup label="Quality">
              {QUALITIES.map((q) => (
                <OptionButton key={q} active={options.quality === q} onClick={() => setOptions((o) => ({ ...o, quality: q }))}>
                  {q}
                </OptionButton>
              ))}
            </OptionGroup>
            {options.quality === "custom" && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-dim w-24">Bitrate (kbps)</span>
                <input
                  type="number"
                  value={options.customBitrateKbps ?? 6000}
                  onChange={(e) => setOptions((o) => ({ ...o, customBitrateKbps: Number(e.target.value) }))}
                  className="flex-1 bg-canvas border border-line rounded px-2 py-1 text-xs outline-none focus:border-accent"
                />
              </div>
            )}
            {options.format === "mp4" && (
              <p className="text-[10px] text-text-dim leading-relaxed">
                MP4 export records locally then converts with ffmpeg.wasm in your browser — this takes real time and CPU. Choose WebM for a faster export.
              </p>
            )}
            {authStatus === "authed" ? (
              <label className="flex items-start gap-2 rounded-lg border border-line bg-panel-raised/30 px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={signExport}
                  onChange={(e) => setSignExport(e.target.checked)}
                  className="mt-0.5 accent-accent"
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-text">
                    <ShieldCheck size={12} className="text-accent" /> Sign &amp; Secure this export
                  </span>
                  <span className="block text-[10px] text-text-dim leading-relaxed mt-0.5">
                    Creates a .fwsig package (SHA-256 + ECDSA P-256) for the finished file and optionally uploads
                    video + package to your signed-video records. The private key stays in this browser.
                  </span>
                </span>
              </label>
            ) : (
              <p className="text-[10px] text-text-dim leading-relaxed">
                Sign in to the Secure Studio to sign exports with your own key.
              </p>
            )}
            <button
              onClick={handleExport}
              className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent/90 text-white text-sm font-medium py-3 rounded-lg shadow-lg shadow-accent/20 transition-colors"
            >
              <Download size={15} /> Export {options.format.toUpperCase()}
            </button>
          </div>
        )}

        {progress && (
          <div className="p-5 space-y-3">
            {progress.phase === "error" ? (
              <p className="text-sm text-red-400">{progress.message}</p>
            ) : progress.phase === "done" && resultUrl ? (
              <div className="space-y-3">
                <p className="text-sm text-text">Export complete</p>
                <a
                  href={resultUrl}
                  download={resultName}
                  className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent/90 text-white text-sm font-medium py-2.5 rounded-md"
                >
                  <Download size={15} /> Download video
                </a>

                {signMessage ? <p className="text-[11px] text-signal">{signMessage}</p> : null}

                {signedPackage ? (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2">
                    <p className="text-[11px] text-emerald-400 flex items-center gap-1.5">
                      <ShieldCheck size={12} /> Signed — SHA-256 {signedPackage.sha256.slice(0, 24)}…
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={downloadSignature}
                        className="flex-1 flex items-center justify-center gap-1.5 bg-panel-raised hover:bg-line border border-line text-text text-xs font-medium py-2 rounded-md"
                      >
                        <Download size={13} /> Download .fwsig
                      </button>
                      {authStatus === "authed" && !uploadResult ? (
                        <button
                          onClick={() => void handleUploadSigned()}
                          disabled={uploading}
                          className="flex-1 flex items-center justify-center gap-1.5 bg-accent hover:bg-accent/90 text-white text-xs font-medium py-2 rounded-md disabled:opacity-50"
                        >
                          {uploading ? "Uploading…" : "Upload signed record"}
                        </button>
                      ) : null}
                    </div>
                    {uploadResult ? (
                      <p className={`text-[10px] ${uploadResult.ok ? "text-emerald-400" : "text-red-400"}`}>
                        {uploadResult.reason}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <p className="text-xs text-text-dim">{progress.message}</p>
                <div className="h-2 rounded-full bg-panel-raised overflow-hidden">
                  <div className="h-full bg-accent transition-all duration-150" style={{ width: `${Math.round(progress.progress * 100)}%` }} />
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-text-dim">
                  <Loader2 size={12} className="animate-spin" />
                  {Math.round(progress.progress * 100)}%
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function OptionGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line/70 bg-panel-raised/30 p-2.5">
      <p className="text-[11px] font-medium text-text mb-2">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function SummaryItem({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1 text-[9px] uppercase tracking-wide text-text-dim">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className="text-[11px] font-medium text-text truncate mt-1 capitalize">{value}</p>
    </div>
  );
}

function OptionButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`text-[11px] px-2.5 py-1.5 rounded-md capitalize ${active ? "bg-accent text-white" : "bg-panel-raised hover:bg-line text-text-dim hover:text-text"}`}
    >
      {children}
    </button>
  );
}
