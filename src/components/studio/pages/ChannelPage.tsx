/**
 * Secure Channel — forward-secret messaging (ST6051CEM §C).
 *
 * Protocol `FramewrightSecureChannel/1`:
 *   1. initiator  → signed proposal: ephemeral ECDH public key + nonce,
 *                   transcript signed by the long-term ECDSA key,
 *   2. recipient  → verifies the initiator's signature against their
 *                   certificate, contributes their own ephemeral key/nonce,
 *                   signs the extended transcript,
 *   3. initiator  → verifies the recipient's signature, both derive
 *                   AES-256-GCM via HKDF-SHA-256 over the full handshake,
 *   4. messages   → AES-256-GCM with canonical AAD (protocol, session id,
 *                   message id, sender, strictly-increasing sequence).
 *
 * Ephemeral private keys exist only in this tab's memory and are discarded
 * after the handshake: compromising a long-term key later cannot decrypt
 * past sessions (forward secrecy).  The relay server stores only signatures,
 * public ephemeral keys and ciphertext — it cannot read or forge messages.
 *
 * Note: two identities cannot be signed in at once in one browser profile —
 * use a second browser (or a private window) for the other participant.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Lock, MessageSquare, RefreshCw, Send, ShieldCheck, XCircle } from "lucide-react";
import { useAuth } from "../../../lib/security/authStore";
import { apiGet, apiPost, ApiError } from "../../../lib/security/api";
import { discoverSigningIdentity, type SigningIdentity } from "../../../lib/security/identity";
import {
  acceptChannel,
  createChannelInitiation,
  finalizeChannelAsInitiator,
  openChannelMessage,
  sealChannelMessage,
  type ChannelAcceptance,
  type ChannelInitiation,
  type ChannelParty,
} from "../../../../shared/session";
import { SECURE_CHANNEL_PROTOCOL } from "../../../../shared/constants";
import type {
  CertificateDetails,
  RecipientInfo,
  SecureMessageRecord,
  SecureSessionRecord,
} from "../../../../shared/types";
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  Fingerprint,
  Notice,
  PageHeader,
  Select,
  Spinner,
  formatTime,
  shortId,
} from "../ui";

/**
 * Session secrets live only in memory (never IndexedDB, never the server):
 * sessionId → { sessionKey, initiatorEphemeralPrivate }.
 */
const channelKeys = new Map<string, { sessionKey?: CryptoKey; ephemeralPrivate?: CryptoKey }>();

function isoFrom(ms: number): string {
  return new Date(ms).toISOString();
}

export default function ChannelPage() {
  const user = useAuth((s) => s.user);

  const [sessions, setSessions] = useState<SecureSessionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [identities, setIdentities] = useState<RecipientInfo[]>([]);
  const [ownCerts, setOwnCerts] = useState<CertificateDetails[]>([]);
  const [identity, setIdentity] = useState<SigningIdentity | null>(null);
  const [loaded, setLoaded] = useState(false);

  const [recipientId, setRecipientId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [messages, setMessages] = useState<(SecureMessageRecord & { text?: string; failed?: boolean })[]>([]);
  const [draft, setDraft] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const session = useMemo(() => sessions.find((s) => s.id === selectedId) ?? null, [sessions, selectedId]);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const [sessionRes, identRes, certRes, signing] = await Promise.all([
        apiGet<{ sessions: SecureSessionRecord[] }>("/api/channels"),
        apiGet<{ identities: RecipientInfo[] }>("/api/recipients/signing"),
        apiGet<{ certificates: CertificateDetails[] }>("/api/certificates"),
        discoverSigningIdentity(user.id),
      ]);
      setSessions(sessionRes.sessions);
      setIdentities(identRes.identities);
      setOwnCerts(certRes.certificates);
      setIdentity(signing);
      if (!recipientId && identRes.identities.length > 0) setRecipientId(identRes.identities[0].user.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }, [user, recipientId]);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Light polling while a session is open (handshakes complete in another
  // browser window, so we must notice state changes).
  useEffect(() => {
    if (!selectedId) return;
    pollRef.current = setInterval(() => {
      void refresh();
    }, 3000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [selectedId, refresh]);

  /** Rebuilds the certificate-backed party for a session from live records. */
  const partyFor = useCallback(
    (certId: string, userId: string, username: string): ChannelParty => {
      const own = ownCerts.find((cert) => cert.id === certId);
      const other = identities.find((entry) => entry.encryptionCertificate.id === certId)?.encryptionCertificate;
      const cert = own ?? other;
      if (!cert) {
        throw new Error(
          `Certificate ${shortId(certId, 10)} is not available any more (revoked, expired or removed) — the handshake cannot be reconstructed.`
        );
      }
      return {
        userId,
        username,
        certificateFingerprint: cert.fingerprint,
        certificatePem: cert.certificatePem,
      };
    },
    [ownCerts, identities]
  );

  const buildInitiation = useCallback(
    (record: SecureSessionRecord): ChannelInitiation => {
      if (!record.recipientCertificateId) {
        throw new Error("This session has no recipient certificate recorded — the handshake cannot be reconstructed.");
      }
      return {
        protocol: SECURE_CHANNEL_PROTOCOL,
        sessionId: record.id,
        initiator: partyFor(record.initiatorCertificateId, record.initiatorId, record.initiatorUsername),
        recipient: partyFor(record.recipientCertificateId, record.recipientId, record.recipientUsername ?? "recipient"),
        initiatorEphemeralPublic: record.initiatorEphemeralPublic,
        initiatorNonce: record.initiatorNonce,
        createdAt: isoFrom(record.initiatorCreatedAt),
      };
    },
    [partyFor]
  );

  const buildAcceptance = useCallback(
    (record: SecureSessionRecord): ChannelAcceptance => {
      if (!record.recipientEphemeralPublic || !record.recipientNonce || record.acceptedAt == null) {
        throw new Error("The acceptance transcript is incomplete.");
      }
      return {
        ...buildInitiation(record),
        recipientEphemeralPublic: record.recipientEphemeralPublic,
        recipientNonce: record.recipientNonce,
        acceptedAt: isoFrom(record.acceptedAt),
      };
    },
    [buildInitiation]
  );

  /* ---------------------------------------------------------- handshake */

  async function initiate() {
    if (!user || !recipientId || !identity) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const target = identities.find((entry) => entry.user.id === recipientId);
      if (!target) throw new Error("Choose a recipient with a valid signing certificate.");

      const sessionId = crypto.randomUUID();
      const result = await createChannelInitiation({
        sessionId,
        initiator: {
          userId: user.id,
          username: user.username,
          certificateFingerprint: identity.cert.fingerprint,
          certificatePem: identity.cert.certificatePem,
        },
        recipient: {
          userId: target.user.id,
          username: target.user.username,
          certificateFingerprint: target.encryptionCertificate.fingerprint,
          certificatePem: target.encryptionCertificate.certificatePem,
        },
        signingKey: identity.vault.privateKey,
      });

      await apiPost("/api/channels", {
        sessionId,
        recipientId: target.user.id,
        initiatorCertificateId: identity.cert.id,
        recipientCertificateId: target.encryptionCertificate.id,
        ephemeralPublic: result.ephemeralPublic,
        nonce: result.nonce,
        signature: result.signature,
        createdAt: result.transcript.createdAt,
      });

      channelKeys.set(sessionId, { ephemeralPrivate: result.ephemeralPrivate });
      setNotice(`Proposal sent to ${target.user.username} — waiting for them to accept (use a second browser profile for the other identity).`);
      setSelectedId(sessionId);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function accept(record: SecureSessionRecord) {
    if (!user || !identity) return;
    setBusy(true);
    setError(null);
    try {
      const initiation = buildInitiation(record);
      const result = await acceptChannel({
        initiation,
        initiationSignature: record.initiatorSignature,
        recipientSigningKey: identity.vault.privateKey,
      });

      await apiPost(`/api/channels/${record.id}/accept`, {
        recipientCertificateId: record.recipientCertificateId,
        ephemeralPublic: result.ephemeralPublic,
        nonce: result.nonce,
        signature: result.signature,
        acceptedAt: result.acceptance.acceptedAt,
      });

      // Ephemeral private is no longer needed; the session key is not.
      channelKeys.set(record.id, { sessionKey: result.sessionKey });
      setNotice("Accepted. Forward the hand-shake back to the initiator to activate the channel.");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function finalize(record: SecureSessionRecord) {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const stored = channelKeys.get(record.id);
      if (!stored?.ephemeralPrivate) {
        throw new Error(
          "The ephemeral private key from this browser tab is gone (page was reloaded). Forward secrecy means it cannot be recovered — start a new session."
        );
      }
      const acceptance = buildAcceptance(record);
      if (!record.recipientSignature) throw new Error("The recipient's signature is missing from the session.");
      const sessionKey = await finalizeChannelAsInitiator({
        acceptance,
        acceptanceSignature: record.recipientSignature,
        initiatorEphemeralPrivate: stored.ephemeralPrivate,
      });

      await apiPost(`/api/channels/${record.id}/finalize`);
      channelKeys.set(record.id, { sessionKey });
      setNotice("Channel active — both sides now share a forward-secret AES-256-GCM key.");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function transition(record: SecureSessionRecord, action: "decline" | "close") {
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/channels/${record.id}/${action}`);
      channelKeys.delete(record.id);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------ messages */

  const loadMessages = useCallback(
    async (record: SecureSessionRecord) => {
      try {
        const res = await apiGet<{ messages: SecureMessageRecord[] }>(`/api/channels/${record.id}/messages`);
        const key = channelKeys.get(record.id)?.sessionKey;
        const decrypted = await Promise.all(
          res.messages.map(async (message) => {
            if (!key) return { ...message, failed: false as const };
            try {
              const text = await openChannelMessage({
                sessionId: record.id,
                messageId: message.id,
                senderId: message.senderId,
                sequence: message.sequence,
                iv: message.iv,
                ciphertext: message.ciphertext,
                sessionKey: key,
              });
              return { ...message, text };
            } catch {
              return { ...message, failed: true as const };
            }
          })
        );
        setMessages(decrypted);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    []
  );

  useEffect(() => {
    if (session && session.status === "active") {
      void loadMessages(session);
    } else {
      setMessages([]);
    }
  }, [session, loadMessages]);

  async function send() {
    if (!session || !user || !draft.trim()) return;
    const key = channelKeys.get(session.id)?.sessionKey;
    if (!key) {
      setError("No session key in this tab — this session was opened elsewhere or the page was reloaded.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const messageId = crypto.randomUUID();
      const sequence = session.lastSequence + 1;
      const sealed = await sealChannelMessage({
        sessionId: session.id,
        messageId,
        senderId: user.id,
        sequence,
        text: draft.trim(),
        sessionKey: key,
      });
      await apiPost(`/api/channels/${session.id}/messages`, {
        messageId,
        sequence,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext,
      });
      setDraft("");
      await refresh();
      if (session) await loadMessages(session);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  /* --------------------------------------------------------------- render */

  const iAmInitiator = session?.initiatorId === user?.id;
  const hasSessionKey = session ? channelKeys.get(session.id)?.sessionKey !== undefined : false;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <PageHeader
        title="Secure Channel"
        subtitle="Authenticated ephemeral ECDH (P-256) → HKDF-SHA-256 → AES-256-GCM, with both hand-shake messages signed by long-term keys. Ephemeral private keys are destroyed after the handshake, so later compromise of a long-term key cannot decrypt recorded traffic."
      />

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {/* New channel ----------------------------------------------------- */}
      <Card
        title="Start a channel"
        action={
          <Btn onClick={() => void refresh()} title="Refresh">
            <RefreshCw size={13} />
          </Btn>
        }
      >
        {!loaded ? (
          <Spinner label="Loading identities…" />
        ) : !identity ? (
          <Notice tone="warn">
            You need an active signing certificate with its private key in this browser to open a channel.
          </Notice>
        ) : identities.length === 0 ? (
          <Notice tone="warn">
            No other account with a valid signing certificate. Create a second identity (e.g.{" "}
            <code>npm run demo:seed</code>) and sign in with it in another browser profile.
          </Notice>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="block space-y-1 flex-1 min-w-56">
              <span className="text-xs font-medium text-text-dim">With</span>
              <Select value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
                {identities.map((entry) => (
                  <option key={entry.user.id} value={entry.user.id}>
                    {entry.user.username} — {entry.encryptionCertificate.subject}
                  </option>
                ))}
              </Select>
            </label>
            <Btn variant="primary" onClick={() => void initiate()} loading={busy} disabled={busy}>
              <Lock size={14} /> Propose session
            </Btn>
          </div>
        )}
        <p className="text-[11px] text-text-dim mt-2">
          Signed in as <span className="text-text">{user?.username}</span>. The other participant must use a
          different browser profile — one browser holds one session cookie.
        </p>
      </Card>

      {/* Sessions -------------------------------------------------------- */}
      <Card title="Sessions">
        {!loaded ? (
          <Spinner label="Loading sessions…" />
        ) : sessions.length === 0 ? (
          <EmptyState title="No sessions yet" hint="Propose one above." />
        ) : (
          <ul className="space-y-1.5">
            {sessions.map((entry) => {
              const active = entry.id === selectedId;
              return (
                <li
                  key={entry.id}
                  className={`border rounded-[10px] overflow-hidden ${active ? "border-accent/50" : "border-line"}`}
                >
                  <button
                    className="w-full flex items-center gap-3 px-3 py-2 bg-panel-raised hover:bg-line/40 text-left text-xs"
                    onClick={() => setSelectedId(active ? null : entry.id)}
                  >
                    <MessageSquare size={14} className="text-accent shrink-0" />
                    <span className="flex-1 truncate">
                      {entry.initiatorUsername} ↔ {entry.recipientUsername}
                    </span>
                    <span className="text-text-dim fw-mono text-[11px]">{shortId(entry.id, 8)}</span>
                    <Badge
                      tone={
                        entry.status === "active"
                          ? "ok"
                          : entry.status === "pending"
                            ? "warn"
                            : entry.status === "declined" || entry.status === "closed"
                              ? "bad"
                              : "info"
                      }
                    >
                      {entry.status}
                    </Badge>
                    <span className="text-text-dim whitespace-nowrap">{entry.messageCount} msgs</span>
                  </button>

                  {active && session ? (
                    <div className="px-3 py-3 border-t border-line space-y-3">
                      <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-[11px] text-text-dim">
                        <span>Proposed {formatTime(entry.initiatorCreatedAt)}</span>
                        {entry.acceptedAt ? <span>Accepted {formatTime(entry.acceptedAt)}</span> : null}
                        <span>
                          Initiator key: <Fingerprint value={entry.initiatorEphemeralPublic} bytes={8} />
                        </span>
                        {entry.recipientEphemeralPublic ? (
                          <span>
                            Recipient key: <Fingerprint value={entry.recipientEphemeralPublic} bytes={8} />
                          </span>
                        ) : null}
                      </div>

                      {/* Handshake state machine */}
                      {entry.status === "pending" && !iAmInitiator ? (
                        <div className="flex items-center gap-2">
                          <Btn variant="primary" onClick={() => void accept(entry)} loading={busy} disabled={busy}>
                            <ShieldCheck size={13} /> Verify proposal &amp; accept
                          </Btn>
                          <Btn variant="danger" onClick={() => void transition(entry, "decline")} disabled={busy}>
                            Decline
                          </Btn>
                          <span className="text-[11px] text-text-dim">
                            Accepting verifies the initiator's signature with their certificate, derives the session
                            key and signs the extended transcript.
                          </span>
                        </div>
                      ) : null}

                      {entry.status === "pending" && iAmInitiator ? (
                        <p className="text-[11px] text-signal">
                          Waiting for {entry.recipientUsername} to accept this proposal…
                        </p>
                      ) : null}

                      {entry.status === "accepted" && iAmInitiator ? (
                        <div className="flex items-center gap-2">
                          <Btn variant="primary" onClick={() => void finalize(entry)} loading={busy} disabled={busy}>
                            Verify acceptance &amp; activate
                          </Btn>
                          <span className="text-[11px] text-text-dim">
                            Verifies the recipient's signature, completes ECDH and derives the shared key.
                          </span>
                        </div>
                      ) : null}

                      {entry.status === "accepted" && !iAmInitiator ? (
                        <p className="text-[11px] text-signal">Waiting for the initiator to finalise…</p>
                      ) : null}

                      {/* Messaging */}
                      {entry.status === "active" ? (
                        hasSessionKey ? (
                          <div className="space-y-2">
                            <ul className="space-y-1 max-h-56 overflow-y-auto pr-1">
                              {messages.length === 0 ? (
                                <li className="text-[11px] text-text-dim">No messages yet.</li>
                              ) : (
                                messages.map((message) => (
                                  <li
                                    key={message.id}
                                    className={`text-xs rounded-[10px] px-2.5 py-1.5 border ${
                                      message.senderId === user?.id
                                        ? "bg-accent/10 border-accent/30 ml-8"
                                        : "bg-panel-raised border-line mr-8"
                                    }`}
                                  >
                                    <p className="text-[11px] text-text-dim mb-0.5">
                                      {message.senderUsername} · #{message.sequence} ·{" "}
                                      {formatTime(message.createdAt)}
                                    </p>
                                    {message.failed ? (
                                      <span className="text-bad">
                                        Could not decrypt — wrong key or tampered ciphertext.
                                      </span>
                                    ) : (
                                      <span className="break-words">{message.text ?? "…"}</span>
                                    )}
                                  </li>
                                ))
                              )}
                            </ul>
                            <div className="flex gap-2">
                              <input
                                value={draft}
                                onChange={(e) => setDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") void send();
                                }}
                                placeholder="Type a message — encrypted with AES-256-GCM before it leaves this tab"
                                className="flex-1 bg-panel-raised border border-line rounded-[10px] px-2.5 py-1.5 text-sm text-text outline-none focus:border-accent"
                              />
                              <Btn variant="primary" onClick={() => void send()} loading={busy} disabled={busy || !draft.trim()}>
                                <Send size={13} /> Send
                              </Btn>
                            </div>
                          </div>
                        ) : (
                          <Notice tone="warn">
                            This session is active, but its key is not present in this tab (it was created in another
                            window, or the page was reloaded). Forward secrecy makes lost keys unrecoverable by
                            design — open a new session to talk.
                          </Notice>
                        )
                      ) : null}

                      {entry.status === "active" || entry.status === "accepted" ? (
                        <div>
                          <Btn variant="ghost" onClick={() => void transition(entry, "close")} disabled={busy}>
                            Close session
                          </Btn>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="grid md:grid-cols-2 gap-4">
        <Notice tone="info">
          <CheckCircle2 size={12} className="inline mr-1" />
          <strong>Replay protection:</strong> every session id is unique and one-time (initiate → accept → finalize
          each fire exactly once), and messages must arrive with sequence = last + 1 and fresh message ids — replays
          and gaps are rejected by the server.
        </Notice>
        <Notice tone="info">
          <XCircle size={12} className="inline mr-1" />
          <strong>Honest limitation:</strong> this UI keeps session keys in tab memory only. Reloading loses them
          (that is the forward-secrecy trade-off), and there is no out-of-band key comparison — certificate trust
          rests on the local CA.
        </Notice>
      </div>
    </div>
  );
}
