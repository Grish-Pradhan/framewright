/**
 * Shared UI primitives for the Security Studio.
 *
 * Everything here uses the existing Framewright design tokens (`bg-panel`,
 * `border-line`, `text-text-dim`, `bg-accent`, …) so the Studio is visually
 * part of the same product as the editor.
 */

import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Copy, FileUp, ShieldAlert, XCircle } from "lucide-react";
import type { SignatureCheck } from "../../../shared/types";

/* ------------------------------------------------------------------ layout */

export function PageHeader({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div className="mb-4">
      <h1 className="font-display text-lg font-semibold tracking-tight">{title}</h1>
      {subtitle ? <p className="text-xs text-text-dim mt-1 max-w-3xl leading-relaxed">{subtitle}</p> : null}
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
    <section className={`fw-panel rounded-xl overflow-hidden ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-line">
          <h2 className="text-sm font-semibold font-display">{title}</h2>
          {action}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/* ----------------------------------------------------------------- buttons */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-accent hover:bg-accent/90 text-white",
  secondary: "bg-panel-raised hover:bg-line/60 text-text border border-line",
  ghost: "text-text-dim hover:text-text hover:bg-panel-raised",
  danger: "bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30",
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
      className={`inline-flex items-center justify-center gap-1.5 text-sm font-medium px-3.5 py-1.5 rounded-md disabled:opacity-40 disabled:cursor-not-allowed ${buttonVariants[variant]} ${className}`}
    >
      {loading ? <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" /> : null}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ badges */

type Tone = "ok" | "bad" | "warn" | "info" | "neutral";

const toneStyles: Record<Tone, string> = {
  ok: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  bad: "bg-red-500/15 text-red-400 border-red-500/30",
  warn: "bg-signal/15 text-signal border-signal/30",
  info: "bg-accent/15 text-accent border-accent/30",
  neutral: "bg-panel-raised text-text-dim border-line",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${toneStyles[tone]}`}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ inputs */

const inputClass =
  "w-full bg-panel-raised border border-line rounded-md px-2.5 py-1.5 text-sm text-text outline-none focus:border-accent placeholder:text-text-dim/60";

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
    <label className="block space-y-1">
      <span className="text-xs font-medium text-text-dim">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-text-dim/80">{hint}</span> : null}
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
      <span className="text-xs font-medium text-text-dim">{label}</span>
      <label
        className={`mt-1 flex items-center gap-3 rounded-md border border-dashed px-3 py-3 cursor-pointer transition-colors ${
          file ? "border-accent/50 bg-accent/5" : "border-line bg-panel-raised hover:border-accent/40"
        }`}
      >
        <FileUp size={16} className={file ? "text-accent" : "text-text-dim"} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm truncate">{file ? file.name : "Choose a file…"}</span>
          <span className="block text-[11px] text-text-dim">
            {file ? `${formatBytes(file.size)}${hint ? ` — ${hint}` : ""}` : (hint ?? "Click to browse")}
          </span>
        </span>
        {file ? (
          <button
            type="button"
            className="text-[11px] text-text-dim hover:text-text px-2 py-1"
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
  const Icon = tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : tone === "ok" ? CheckCircle2 : ShieldAlert;
  return (
    <div className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-relaxed ${toneStyles[tone]}`}>
      <Icon size={14} className="mt-0.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Spinner({ label = "Working…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-text-dim">
      <span className="w-3.5 h-3.5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
      {label}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="text-center py-8">
      <p className="text-sm text-text-dim">{title}</p>
      {hint ? <p className="text-[11px] text-text-dim/70 mt-1">{hint}</p> : null}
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
            <CheckCircle2 size={13} className="text-emerald-400 mt-0.5 shrink-0" />
          ) : (
            <XCircle size={13} className="text-red-400 mt-0.5 shrink-0" />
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
  const shown = value.length > bytes * 2 ? `${value.slice(0, bytes)}…` : value;
  return (
    <button
      type="button"
      title={value}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="inline-flex items-center gap-1 font-mono text-[11px] text-text-dim hover:text-text"
    >
      {shown}
      <Copy size={11} className={copied ? "text-emerald-400" : ""} />
    </button>
  );
}

/* ------------------------------------------------------------------ misc */

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="fw-panel rounded-lg px-3 py-2.5">
      <p className="text-[11px] text-text-dim uppercase tracking-wide">{label}</p>
      <p className="font-display text-xl font-semibold mt-0.5">{value}</p>
      {hint ? <p className="text-[10px] text-text-dim/80 mt-0.5">{hint}</p> : null}
    </div>
  );
}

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
  return value.length > keep + 4 ? `${value.slice(0, keep)}…` : value;
}
