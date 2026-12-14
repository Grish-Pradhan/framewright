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
import { ArrowLeft, ShieldCheck } from "lucide-react";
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
        <div className="hidden lg:flex flex-col justify-between gap-10 border-r border-line bg-panel px-10 py-8">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-text-dim">
              <ShieldCheck size={13} className="text-accent" aria-hidden="true" />
              Secure Studio
            </p>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] leading-snug mt-5 max-w-[22rem]">
              Prove where a video came from, and who has seen it.
            </h1>
            <p className="text-[14px] text-text-dim mt-3 max-w-[26rem] leading-relaxed">
              Sign footage, encrypt deliverables for a specific recipient, and keep a local record
              of every operation. The editor and your projects stay open without an account.
            </p>

            <dl className="mt-8 max-w-[26rem] border-t border-line text-[13px]">
              {FACTS.map(({ term, detail }) => (
                <div key={term} className="py-2 border-b border-line">
                  <dt className="text-text font-medium">{term}</dt>
                  <dd className="text-text-dim mt-0.5 leading-relaxed">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>

          <p className="text-xs text-text-dim/70 max-w-[26rem] leading-relaxed">
            The local certificate authority is a <em>demonstration</em> trust anchor for this
            machine. It does not establish globally trusted identities.
          </p>
        </div>

        {/* Form column ---------------------------------------------- */}
        <div className="flex items-start lg:items-center justify-center px-6 py-10">
          <div className="w-full max-w-[340px]">
            <h2 className="text-[20px] font-semibold tracking-[-0.01em]">
              {mode === "login" ? "Sign in" : "Create an account"}
            </h2>
            <p className="text-[14px] text-text-dim mt-1.5 leading-relaxed">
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
