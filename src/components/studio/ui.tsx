/**
 * Shared UI primitives for the Security Studio.
 *
 * Everything here is built on the product tokens (`bg-panel`, `border-line`,
 * `text-text-dim`, `text-accent`, ...) so the Studio and the editor read as one
 * application.  The visual rules are deliberately narrow:
 *
 *   - one 18 / 14 / 12 / 11 type scale, sentence case except table heads
 *   - 30 px controls, 4 px radius, hairline borders, no shadows or gradients
 *   - accent colour is reserved for interactive and selected states
 */

import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Copy, FileUp, ShieldAlert, XCircle } from "lucide-react";
import type { SignatureCheck } from "../../../shared/types";

/* ------------------------------------------------------------------ layout */

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-6 pb-5 mb-6">
      <div className="min-w-0">
        <h1 className="font-display text-[32px] font-bold tracking-[-0.02em] leading-tight">{title}</h1>
        {subtitle ? (
          <p className="text-[15px] text-text-dim mt-2 max-w-2xl leading-relaxed">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="shrink-0 flex items-center gap-2 pt-1">{actions}</div> : null}
    </div>
  );
}

export function Card({
  title,
  action,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-[14px] border border-line bg-panel overflow-hidden ${className}`}>
      {title || action ? (
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-line">
          <h2 className="text-[16px] font-semibold tracking-[-0.005em] truncate">{title}</h2>
          {action}
        </div>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  );
}

/* ----------------------------------------------------------------- buttons */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-[#0e0f11] hover:bg-[#f0b72e] border border-transparent font-semibold",
  secondary: "bg-transparent text-text border border-line hover:bg-panel-raised hover:border-line-strong",
  ghost: "text-text-dim hover:text-text hover:bg-panel-raised border border-transparent",
  danger: "bg-transparent text-bad border border-bad/35 hover:bg-bad/10",
};

export function Btn({
  variant = "secondary",
  className = "",
  loading = false,
  disabled,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 h-[38px] px-4 text-[13px] font-medium rounded-[10px] whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${buttonVariants[variant]} ${className}`}
    >
      {loading ? (
        <span className="w-3 h-3 border-[1.5px] border-current border-t-transparent rounded-full animate-spin" />
      ) : null}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ badges */

type Tone = "ok" | "bad" | "warn" | "info" | "neutral";

const toneText: Record<Tone, string> = {
  ok: "text-ok",
  bad: "text-bad",
  warn: "text-warn",
  info: "text-accent",
  neutral: "text-text-dim",
};

const toneBg: Record<Tone, string> = {
  ok: "bg-ok/10",
  bad: "bg-bad/10",
  warn: "bg-warn/10",
  info: "bg-accent/10",
  neutral: "bg-panel-raised",
};

/** Small status label. A leading dot is rendered for semantic tones so the
 *  state is never carried by colour alone. */
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  const dot = tone !== "neutral" && tone !== "info";
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium leading-4 px-2 py-0.5 rounded ${toneText[tone]} ${toneBg[tone]}`}
    >
      {dot ? <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ inputs */

const inputClass =
  "w-full bg-canvas/40 border border-line-strong rounded-[10px] px-3.5 h-[42px] text-[14px] text-text outline-none focus:border-accent placeholder:text-text-dim/55";

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs font-medium text-text-dim">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-text-dim/80 leading-snug">{hint}</span> : null}
    </label>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

/* ------------------------------------------------------------- file picker */

export function FilePicker({
  label,
  accept,
  file,
  onFile,
  hint,
}: {
  label: string;
  accept?: string;
  file: File | null;
  onFile(file: File | null): void;
  hint?: string;
}) {
  return (
    <div>
      <span className="block text-xs font-medium text-text-dim mb-1.5">{label}</span>
      <label
        className={`flex items-center gap-3 rounded-sm border border-dashed px-3 py-2.5 cursor-pointer transition-colors ${
          file ? "border-accent/50 bg-accent/5" : "border-line bg-panel hover:border-line-strong"
        }`}
      >
        <FileUp size={15} className={file ? "text-accent" : "text-text-dim"} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] truncate">{file ? file.name : "Choose a file..."}</span>
          <span className="block text-xs text-text-dim mt-0.5">
            {file ? `${formatBytes(file.size)}${hint ? ` — ${hint}` : ""}` : (hint ?? "Click to browse")}
          </span>
        </span>
        {file ? (
          <button
            type="button"
            className="text-xs text-text-dim hover:text-text px-1.5 py-1 rounded hover:bg-panel-raised"
            onClick={(event) => {
              event.preventDefault();
              onFile(null);
            }}
          >
            Clear
          </button>
        ) : null}
        <input
          type="file"
          accept={accept}
          className="hidden"
          onChange={(event) => onFile(event.target.files?.[0] ?? null)}
        />
      </label>
    </div>
  );
}

/* ---------------------------------------------------------------- feedback */

export function Notice({
  tone = "info",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  const Icon =
    tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : tone === "ok" ? CheckCircle2 : ShieldAlert;
  const rule: Record<Tone, string> = {
    ok: "border-l-ok",
    bad: "border-l-bad",
    warn: "border-l-warn",
    info: "border-l-accent",
    neutral: "border-l-line-strong",
  };
  return (
    <div
      className={`flex items-start gap-2 border-l-2 pl-2.5 pr-3 py-2 text-[13px] leading-relaxed rounded-r-sm ${rule[tone]} ${toneBg[tone]}`}
    >
      <Icon size={14} className={`mt-[1px] shrink-0 ${toneText[tone]}`} aria-hidden="true" />
      <div className="min-w-0 text-text">{children}</div>
    </div>
  );
}

export function Spinner({ label = "Working..." }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px] text-text-dim">
      <span className="w-3 h-3 border-[1.5px] border-accent border-t-transparent rounded-full animate-spin" />
      {label}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="py-7 text-center">
      <p className="text-[14px] text-text-dim">{title}</p>
      {hint ? <p className="text-xs text-text-dim/75 mt-1.5 max-w-sm mx-auto leading-relaxed">{hint}</p> : null}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------- check lists */

export function Checks({ checks }: { checks: SignatureCheck[] }) {
  return (
    <ul className="space-y-1.5">
      {checks.map((check, index) => (
        <li key={`${check.name}-${index}`} className="flex items-start gap-2 text-xs">
          {check.passed ? (
            <CheckCircle2 size={13} className="text-ok mt-0.5 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle size={13} className="text-bad mt-0.5 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0">
            <span className="font-medium">{check.name}</span>
            <span className="text-text-dim"> — {check.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------------------------------------- fingerprint */

export function Fingerprint({ value, bytes = 16 }: { value: string; bytes?: number }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-text-dim">—</span>;
  const shown = value.length > bytes * 2 ? `${value.slice(0, bytes)}...` : value;
  return (
    <button
      type="button"
      title={`Copy full fingerprint: ${value}`}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="inline-flex items-center gap-1 fw-mono text-text-dim hover:text-text rounded-sm"
    >
      {shown}
      <Copy size={11} className={copied ? "text-ok" : "opacity-60"} aria-hidden="true" />
      <span className="sr-only">{copied ? "Copied" : "Copy fingerprint"}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ misc */

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

export function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

/** Shortens a UUID / package id for compact table display. */
export function shortId(value: string, keep = 8): string {
  return value.length > keep + 4 ? `${value.slice(0, keep)}...` : value;
}

