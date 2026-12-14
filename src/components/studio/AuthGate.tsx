/**
 * Sign-in / registration gate for the Security Studio.
 *
 * The password is sent once over the local API; the server answers with an
 * `HttpOnly` cookie.  Nothing about the session is stored in JavaScript.
 *
 * Layout: a two-column split.  The left column states what the Studio is and
 * where the trust comes from; the right column is the form and nothing else.
 */

import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView } from "../../lib/security/appView";
import { Btn, Field, Input, Notice } from "./ui";

const FACTS: { term: string; detail: string }[] = [
  { term: "Private keys", detail: "P-256 ECDSA and RSA-OAEP, non-extractable in this browser" },
  { term: "Certificates", detail: "X.509, issued by this machine's local CA" },
  { term: "Accounts", detail: "SQLite on this machine · scrypt password hashes" },
  { term: "Sessions", detail: "Opaque HttpOnly cookie, revoked on sign-out" },
];

export default function AuthGate() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const { login, register, busy, error } = useAuth();
  const setView = useAppView((s) => s.setView);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (mode === "login") {
      await login(identifier.trim(), password);
    } else {
      await register(username.trim(), email.trim(), password);
    }
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="min-h-full grid lg:grid-cols-[minmax(0,1fr)_440px]">
        {/* Context column ------------------------------------------- */}
        <div className="hidden lg:flex flex-col justify-between gap-10 border-r border-line bg-panel/40 px-10 py-10">
          <div>
            <div className="inline-flex items-center gap-2.5 border border-line rounded-full px-3.5 py-2 mb-6">
              <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" aria-hidden="true" />
              <span className="font-mono text-[11px] font-medium tracking-[0.02em] text-text-dim">00:00:01:00 — SECURE STUDIO</span>
            </div>
            <h1 className="font-display text-[40px] font-bold tracking-[-0.025em] leading-[1.05] max-w-[26rem]">
              Prove where a video came from.
              <span className="block text-accent">Control who sees it.</span>
            </h1>
            <p className="text-[16px] text-text-dim mt-5 max-w-[28rem] leading-relaxed">
              Sign footage, encrypt deliverables for a specific recipient, and keep a local record
              of every operation. The editor and your projects stay open without an account.
            </p>

            <dl className="mt-8 max-w-[28rem] border-t border-line text-[13px]">
              {FACTS.map(({ term, detail }) => (
                <div key={term} className="py-3 border-b border-line">
                  <dt className="text-text font-medium">{term}</dt>
                  <dd className="text-text-dim mt-1 leading-relaxed">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>

          <p className="text-xs text-text-dim/70 max-w-[28rem] leading-relaxed">
            The local certificate authority is a <em>demonstration</em> trust anchor for this
            machine. It does not establish globally trusted identities.
          </p>
        </div>

        {/* Form column ---------------------------------------------- */}
        <div className="flex items-start lg:items-center justify-center px-6 py-10">
          <div className="w-full max-w-[360px]">
            <p className="font-mono text-[11px] tracking-[0.06em] text-text-dim uppercase mb-3">{mode === "login" ? "Account access" : "New account"}</p>
            <h2 className="font-display text-[32px] font-bold tracking-[-0.02em] leading-tight">
              {mode === "login" ? "Sign in" : "Create an account"}
            </h2>
            <p className="text-[15px] text-text-dim mt-2 leading-relaxed">
              {mode === "login"
                ? "Use the account you created on this machine."
                : "The account is stored in the local database only."}
            </p>

            <form onSubmit={submit} className="mt-5 space-y-3.5" noValidate={false}>
              {mode === "login" ? (
                <Field label="Username or email">
                  <Input
                    name="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    required
                  />
                </Field>
              ) : (
                <>
                  <Field label="Username" hint="3–32 characters: letters, numbers, - and _">
                    <Input
                      name="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      autoFocus
                      required
                    />
                  </Field>
                  <Field label="Email">
                    <Input
                      name="email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                      required
                    />
                  </Field>
                </>
              )}

              <Field
                label="Password"
                hint={mode === "register" ? "At least 8 characters." : undefined}
              >
                <Input
                  name="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  required
                />
              </Field>

              <div aria-live="polite">
                {error ? <Notice tone="bad">{error}</Notice> : null}
              </div>

              <Btn variant="primary" className="w-full" loading={busy} type="submit">
                {mode === "login" ? "Sign in" : "Create account"}
              </Btn>
            </form>

            <div className="mt-4 pt-3 border-t border-line flex items-center justify-between gap-3">
              <button
                type="button"
                className="text-[13px] text-text-dim hover:text-text rounded-sm"
                onClick={() => setMode(mode === "login" ? "register" : "login")}
              >
                {mode === "login" ? "Need an account? Register" : "Have an account? Sign in"}
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1 text-[13px] text-text-dim hover:text-text rounded-sm"
                onClick={() => setView("home")}
              >
                <ArrowLeft size={12} aria-hidden="true" />
                Projects
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
