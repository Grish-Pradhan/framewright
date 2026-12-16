/**
 * Shared data-transfer types used by both the frontend API client and the
 * backend.  Keeping them in one place guarantees the UI and the server always
 * agree on field names and enum values.
 */

export type KeyType = "signing" | "encryption";
export type KeySource = "generated" | "imported";
export type CertificatePurpose = "signing" | "encryption" | "ca" | "external";
export type CertificateStatus = "active" | "revoked" | "expired";
export type CertificateSource = "local-ca" | "self-signed" | "external";

export interface UserSummary {
  id: string;
  username: string;
  email: string;
  createdAt: number;
}

export interface AuthSession {
  user: UserSummary;
  expiresAt: number;
}

export interface KeyPairRecord {
  id: string;
  userId: string;
  keyType: KeyType;
  algorithm: string;
  publicKey: string; // base64 SPKI
  keyFingerprint: string; // lowercase hex SHA-256 of SPKI
  label: string;
  source: KeySource;
  hasEncryptedBackup: boolean;
  createdAt: number;
}

export interface CertificateRecord {
  id: string;
  userId: string;
  keyPairId: string | null;
  subject: string;
  issuer: string;
  serialNumber: string;
  fingerprint: string; // SHA-256 of certificate DER
  publicKeyFingerprint: string; // SHA-256 of SPKI
  purpose: CertificatePurpose;
  source: CertificateSource;
  status: CertificateStatus;
  issuedAt: number;
  expiresAt: number;
  revokedAt: number | null;
  revocationReason: string | null;
  ownerUsername?: string;
}

export interface CertificateDetails extends CertificateRecord {
  certificatePem: string;
  publicKey: string; // base64 SPKI
}

export interface CertificateValidationResult {
  valid: boolean;
  trusted: boolean;
  trustedBy: "local-ca" | "explicit-trust" | "self-signed" | "untrusted" | null;
  purpose: CertificatePurpose | null;
  expired: boolean;
  notYetValid: boolean;
  revoked: boolean;
  revocationReason: string | null;
  signatureValid: boolean;
  chainValid: boolean;
  subject: string;
  issuer: string;
  serialNumber: string;
  fingerprint: string;
  publicKeyFingerprint: string;
  keyType: "ec" | "rsa" | "unknown";
  issuedAt: number | null;
  expiresAt: number | null;
  reason: string;
}

export interface SignatureCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface SignatureVerificationResult {
  ok: boolean;
  overallStatus: "valid" | "invalid";
  reason: string;
  packageId: string | null;
  checks: SignatureCheck[];
  videoSha256: string | null;
  videoSize: number | null;
  signerUserId: string | null;
  signerUsername: string | null;
  certificateFingerprint: string | null;
  signedAt: number | null;
  certificate: CertificateValidationResult | null;
  replay: { seenBefore: boolean; samePayload: boolean } | null;
}

export interface SignedVideoRecord {
  id: string;
  userId: string;
  projectId: string | null;
  originalFilename: string;
  sha256Hash: string;
  fileSize: number;
  certificateId: string | null;
  packageId: string;
  signedAt: number;
  createdAt: number;
  signerUsername?: string;
}

export interface EncryptedVideoRecord {
  id: string;
  userId: string;
  senderId: string;
  recipientId: string;
  originalFilename: string;
  fileSize: number;
  sha256Hash: string | null;
  packageId: string;
  encryptionAlgorithm: string;
  status: "pending" | "decrypted" | "expired";
  createdAt: number;
  senderUsername?: string;
  recipientUsername?: string;
}

export interface RecipientInfo {
  user: UserSummary;
  encryptionCertificate: CertificateDetails;
  validation: CertificateValidationResult;
}

export interface SecurityDashboard {
  keyPairs: number;
  certificates: number;
  activeCertificates: number;
  revokedCertificates: number;
  expiringCertificates: { id: string; subject: string; expiresAt: number; daysLeft: number }[];
  signedVideos: number;
  encryptedVideos: number;
  recentVerifications: AuditLogEntry[];
  recentAudit: AuditLogEntry[];
  secureSessions: number;
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  username: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  result: "success" | "failure";
  details: string | null;
  timestamp: number;
}

export interface TrustedCertificateRecord {
  id: string;
  userId: string;
  certificateId: string;
  trustedAt: number;
  subject?: string;
  fingerprint?: string;
}

export interface RevocationRecord {
  id: string;
  certificateId: string;
  reason: string;
  revokedAt: number;
  subject?: string;
  serialNumber?: string;
}

export interface SecureSessionRecord {
  id: string;
  initiatorId: string;
  recipientId: string;
  initiatorCertificateId: string;
  recipientCertificateId: string | null;
  initiatorUsername: string;
  recipientUsername: string;
  initiatorEphemeralPublic: string;
  initiatorNonce: string;
  initiatorSignature: string;
  initiatorCreatedAt: number;
  status: "pending" | "accepted" | "declined" | "active" | "closed";
  recipientEphemeralPublic: string | null;
  recipientNonce: string | null;
  recipientSignature: string | null;
  acceptedAt: number | null;
  messageCount: number;
  lastMessageAt: number | null;
  lastSequence: number;
}

export interface SecureMessageRecord {
  id: string;
  sessionId: string;
  senderId: string;
  senderUsername: string;
  sequence: number;
  iv: string;
  ciphertext: string;
  createdAt: number;
}

export interface ProjectRecord {
  id: string;
  userId: string;
  projectName: string;
  createdAt: number;
  updatedAt: number;
}

export interface LabSimulation {
  id: string;
  title: string;
  category: string;
  description: string;
  expected: string;
  passed: boolean;
  steps: { label: string; detail: string; ok: boolean }[];
}

export interface LabRunResult {
  ranAt: number;
  durationMs: number;
  passed: number;
  failed: number;
  simulations: LabSimulation[];
}


export type TeamRole = "owner" | "admin" | "editor" | "viewer";
export type TeamMemberStatus = "active" | "removed";
export type TeamInvitationStatus = "pending" | "accepted" | "rejected" | "cancelled" | "expired";
export type ResourceType = "signed_video" | "encrypted_video" | "project";
export type FileVisibility = "private" | "team" | "selected" | "public_verification";
export type FilePermissionType = "view" | "download" | "verify" | "edit";

export interface TeamRecord {
  id: string;
  name: string;
  description: string;
  logoPath?: string | null;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
  role?: TeamRole;
}

export interface TeamMemberRecord {
  id: string;
  teamId: string;
  userId: string;
  username: string;
  email?: string;
  role: TeamRole;
  status: TeamMemberStatus;
  joinedAt: number;
}

export interface TeamInvitationRecord {
  id: string;
  teamId: string;
  teamName: string;
  invitedUserId: string;
  invitedUsername?: string;
  invitedBy: string;
  invitedByUsername?: string;
  status: TeamInvitationStatus;
  expiresAt: number;
  createdAt: number;
  respondedAt?: number | null;
}

export interface TeamFileRecord {
  id: string;
  teamId: string;
  resourceType: ResourceType;
  resourceId: string;
  sharedBy: string;
  sharedByUsername?: string;
  visibility: FileVisibility;
  createdAt: number;
  name?: string;
}

export interface FilePermissionRecord {
  id: string;
  resourceType: ResourceType;
  resourceId: string;
  userId: string;
  username?: string;
  teamId?: string | null;
  permissionType: FilePermissionType;
  grantedBy: string;
  createdAt: number;
}

export interface TeamAuditLogRecord {
  id: string;
  teamId?: string | null;
  actorId?: string | null;
  actorUsername?: string | null;
  action: string;
  resourceId?: string | null;
  metadata?: unknown;
  createdAt: number;
}

export interface ShareLinkRecord {
  id: string;
  resourceType: "signed_video" | "encrypted_video";
  resourceId: string;
  permission: "view" | "download" | "verify";
  expiresAt: number;
  revokedAt?: number | null;
  createdAt: number;
  url?: string;
}
