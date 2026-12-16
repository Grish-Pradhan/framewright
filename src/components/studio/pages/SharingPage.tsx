/**
 * Secure Sharing — move signed and encrypted videos between machines using
 * nothing but files.
 *
 * There is no cloud storage in this product: sharing means downloading the
 * media + its `.fwsig` / `.fwenc` package and transferring them by any
 * channel the user trusts (USB stick, mail, chat).  Verification and
 * decryption happen on the receiving machine.
 */

import { useCallback, useEffect, useState } from "react";
import { Download, FileCheck2, Link2, LockOpen, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useAppView } from "../../../lib/security/appView";
import { apiDelete, apiDownload, apiGet, apiPost, apiUpload, ApiError } from "../../../lib/security/api";
import type { EncryptedVideoRecord, SignedVideoRecord } from "../../../../shared/types";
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
  Spinner,
  formatBytes,
  formatTime,
  shortId,
} from "../ui";

type Tab = "signed" | "received" | "sent";

export default function SharingPage() {
  const setPage = useAppView((s) => s.setPage);

  const [tab, setTab] = useState<Tab>("signed");
  const [signed, setSigned] = useState<SignedVideoRecord[]>([]);
  const [received, setReceived] = useState<EncryptedVideoRecord[]>([]);
  const [sent, setSent] = useState<EncryptedVideoRecord[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [signedRes, recvRes, sentRes] = await Promise.all([
        apiGet<{ signedVideos: SignedVideoRecord[] }>("/api/signed-videos"),
        apiGet<{ encryptedVideos: EncryptedVideoRecord[] }>("/api/encrypted-videos?side=received"),
        apiGet<{ encryptedVideos: EncryptedVideoRecord[] }>("/api/encrypted-videos?side=sent"),
      ]);
      setSigned(signedRes.signedVideos);
      setReceived(recvRes.encryptedVideos);
      setSent(sentRes.encryptedVideos);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function importOffline() {
    if (!importFile) return;
    setImportBusy(true);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.append("mode", "import");
      form.append("package", importFile, importFile.name);
      await apiUpload("/api/encrypted-videos", form);
      setNotice("Package imported — it is now in your received list.");
      setImportFile(null);
      setTab("received");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setImportBusy(false);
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

  async function removeEncrypted(id: string) {
    try {
      await apiDelete(`/api/encrypted-videos/${id}`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "signed", label: "Signed videos", count: signed.length },
    { id: "received", label: "Received", count: received.length },
    { id: "sent", label: "Sent", count: sent.length },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <PageHeader
        title="Secure Sharing"
        subtitle="Share videos as files plus their cryptographic packages. Nothing is uploaded to any third party — the packages travel however you deliver them."
      />

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {/* How it works ---------------------------------------------------- */}
      <Card title="How sharing works">
        <div className="grid md:grid-cols-2 gap-4 text-xs leading-relaxed">
          <div className="space-y-2">
            <p className="font-medium flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-accent" /> Signed video (integrity + identity)
            </p>
            <ol className="space-y-1 text-text-dim list-decimal list-inside">
              <li>Sign Video creates a <code>.fwsig</code> package next to your file.</li>
              <li>Send <em>both</em> files to the recipient by any channel.</li>
              <li>The recipient opens Verify Video, selects both files, and the hash of the <em>received</em> file is re-computed and checked against the signed package.</li>
              <li>Any change in transit → hash mismatch → rejected. A valid signature proves who signed it and that the bytes are unchanged.</li>
            </ol>
          </div>
          <div className="space-y-2">
            <p className="font-medium flex items-center gap-1.5">
              <LockOpen size={14} className="text-accent" /> Encrypted package (confidentiality)
            </p>
            <ol className="space-y-1 text-text-dim list-decimal list-inside">
              <li>Encrypt Video produces a single <code>.fwenc</code> file addressed to one recipient certificate.</li>
              <li>Deliver the file — an interceptor sees only ciphertext.</li>
              <li>The recipient needs the matching private key <em>in their own browser vault</em> (restore it from a backup in Key Management).</li>
              <li>Decrypt Video authenticates sender, key binding and every chunk before saving the plaintext.</li>
            </ol>
          </div>
        </div>
      </Card>

      {/* Import offline package ------------------------------------------ */}
      <Card
        title="Import an offline package"
        action={
          <Btn onClick={() => void importOffline()} loading={importBusy} disabled={!importFile || importBusy}>
            <Upload size={13} /> Import
          </Btn>
        }
      >
        <FilePicker
          label="A .fwenc file someone handed you"
          accept=".fwenc,application/octet-stream"
          file={importFile}
          onFile={(f) => {
            setImportFile(f);
            setError(null);
            setNotice(null);
          }}
          hint="the server rejects packages not addressed to your certificate"
        />
      </Card>

      {/* Lists ------------------------------------------------------------ */}
      <Card
        title="Your files"
        action={
          <div className="flex rounded-[10px] border border-line overflow-hidden text-xs">
            {tabs.map((entry) => (
              <button
                key={entry.id}
                onClick={() => setTab(entry.id)}
                className={`px-3 py-1.5 ${tab === entry.id ? "bg-accent text-white" : "bg-panel-raised text-text-dim hover:text-text"}`}
              >
                {entry.label} ({entry.count})
              </button>
            ))}
          </div>
        }
      >
        {!loaded ? (
          <Spinner label="Loading…" />
        ) : tab === "signed" ? (
          signed.length === 0 ? (
            <EmptyState title="No signed videos yet" hint="Use Sign Video to create one." />
          ) : (
            <ul className="space-y-1.5">
              {signed.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 bg-panel-raised border border-line rounded-[10px] px-3 py-2 text-xs">
                  <FileCheck2 size={15} className="text-accent shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{entry.originalFilename}</p>
                    <p className="text-[11px] text-text-dim">
                      {formatBytes(entry.fileSize)} · signed {formatTime(entry.signedAt)} · package{" "}
                      <Fingerprint value={entry.packageId} bytes={8} />
                    </p>
                    <p className="text-[11px] text-text-dim font-mono">ID: {entry.id} <button type="button" className="underline ml-1" onClick={() => void navigator.clipboard.writeText(entry.id)}>copy</button></p>
                  </div>
                  <Btn onClick={() => void apiDownload(`/api/signed-videos/${entry.id}/video`, entry.originalFilename)} title="Download video">
                    <Download size={12} /> Video
                  </Btn>
                  <Btn
                    onClick={() => void apiDownload(`/api/signed-videos/${entry.id}/signature`, `${entry.originalFilename}.fwsig`)}
                    title="Download signature package"
                  >
                    <Download size={12} /> .fwsig
                  </Btn>
                  <Btn variant="danger" onClick={() => void removeSigned(entry.id)} title="Delete">
                    <Trash2 size={12} />
                  </Btn>
                </li>
              ))}
            </ul>
          )
        ) : tab === "received" ? (
          received.length === 0 ? (
            <EmptyState title="No packages addressed to you" hint="Import an offline file above, or ask someone to encrypt one to you." />
          ) : (
            <ul className="space-y-1.5">
              {received.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 bg-panel-raised border border-line rounded-[10px] px-3 py-2 text-xs">
                  <LockOpen size={15} className="text-accent shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">
                      {entry.originalFilename} <span className="text-text-dim">from {entry.senderUsername ?? "?"}</span>
                    </p>
                    <p className="text-[11px] text-text-dim">
                      {formatBytes(entry.fileSize)} · {formatTime(entry.createdAt)} · {shortId(entry.packageId)} ·{" "}
                      {entry.status}
                    </p>
                    <p className="text-[11px] text-text-dim font-mono">ID: {entry.id} <button type="button" className="underline ml-1" onClick={() => void navigator.clipboard.writeText(entry.id)}>copy</button></p>
                  </div>
                  <Btn onClick={() => void apiDownload(`/api/encrypted-videos/${entry.id}/package`, `${entry.packageId}.fwenc`)} title="Download package">
                    <Download size={12} /> .fwenc
                  </Btn>
                  <Btn variant="primary" onClick={() => setPage("decrypt")}>
                    Decrypt
                  </Btn>
                  <Btn variant="danger" onClick={() => void removeEncrypted(entry.id)} title="Delete">
                    <Trash2 size={12} />
                  </Btn>
                </li>
              ))}
            </ul>
          )
        ) : sent.length === 0 ? (
          <EmptyState title="You haven't sent any encrypted packages" hint="Use Encrypt Video to create one." />
        ) : (
          <ul className="space-y-1.5">
            {sent.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 bg-panel-raised border border-line rounded-[10px] px-3 py-2 text-xs">
                <LockOpen size={15} className="text-text-dim shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate">
                    {entry.originalFilename} <span className="text-text-dim">to {entry.recipientUsername ?? "?"}</span>
                  </p>
                  <p className="text-[11px] text-text-dim">
                    {formatBytes(entry.fileSize)} · {formatTime(entry.createdAt)} ·{" "}
                    <Badge tone={entry.status === "decrypted" ? "ok" : "neutral"}>{entry.status}</Badge>
                  </p>
                  <p className="text-[11px] text-text-dim font-mono">ID: {entry.id} <button type="button" className="underline ml-1" onClick={() => void navigator.clipboard.writeText(entry.id)}>copy</button></p>
                </div>
                <Btn onClick={() => void apiDownload(`/api/encrypted-videos/${entry.id}/package`, `${entry.packageId}.fwenc`)} title="Download package">
                  <Download size={12} /> .fwenc
                </Btn>
                <Btn variant="danger" onClick={() => void removeEncrypted(entry.id)} title="Delete">
                  <Trash2 size={12} />
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </Card>

            <Card title="Share / permissions (owner)">
        <p className="text-[13px] text-text-dim mb-3">Grant a specific user access to a resource you own, or create an expiring share link.</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-2">
            <select id="perm-resource-type" className="w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text">
              <option value="signed_video">Signed video</option>
              <option value="encrypted_video">Encrypted package</option>
            </select>
            <Input id="perm-resource-id" placeholder="Resource ID" />
            <Input id="perm-username" placeholder="Username to grant" />
            <select id="perm-type" className="w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text">
              <option value="view">view</option>
              <option value="download">download</option>
              <option value="verify">verify</option>
            </select>
            <Btn variant="primary" onClick={async()=>{ try{ const rt=(document.getElementById('perm-resource-type') as HTMLSelectElement).value; const rid=(document.getElementById('perm-resource-id') as HTMLInputElement).value.trim(); const username=(document.getElementById('perm-username') as HTMLInputElement).value.trim(); const permissionType=(document.getElementById('perm-type') as HTMLSelectElement).value; await apiPost(`/api/resources/${rt}/${rid}/permissions`, { username, permissionType }); alert('Permission granted.'); } catch(e){ alert(e instanceof Error?e.message:String(e)); } }}>Grant permission</Btn>
          </div>
          <div className="space-y-2">
            <select id="link-resource-type" className="w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text">
              <option value="signed_video">Signed package (.fwsig)</option>
              <option value="encrypted_video">Encrypted package (.fwenc)</option>
            </select>
            <Input id="link-resource-id" placeholder="Resource ID" />
            <Btn onClick={async()=>{ try{ const rt=(document.getElementById('link-resource-type') as HTMLSelectElement).value; const rid=(document.getElementById('link-resource-id') as HTMLInputElement).value.trim(); const res=await apiPost<{shareLink:{url:string}}>(`/api/share-links`, { resourceType:rt, resourceId:rid, permission:'download', expiresInHours:24 }); await navigator.clipboard?.writeText(res.shareLink.url).catch(()=>{}); alert('Share link (24h): '+res.shareLink.url); } catch(e){ alert(e instanceof Error?e.message:String(e)); } }}><Link2 size={14}/> Create 24h share link</Btn>
            <p className="text-[12px] text-text-dim">Recipients still need matching keys/certificates to decrypt/verify. Removing a member revokes future app access, not files already downloaded.</p>
          </div>
        </div>
      </Card>

      <Notice tone="info">
        Delivered files are ordinary files: anyone holding the <code>.fwenc</code> package sees only ciphertext, and
        anyone holding a video + <code>.fwsig</code> can verify it — but only your recipients' own keys can open
        encrypted content. Keep backup passwords out of the same channel you use to send the file.
      </Notice>
    </div>
  );
}
