/**
 * Sign-in / registration — styled to match the Cutroom reference layout,
 * with Framewright's real (local-only) account model. No fake OAuth, no fake
 * "forgot password", no fake plan/terms.
 */

import { useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView } from "../../lib/security/appView";

const FACTS = [
  { title: "Local account.", body: "Stored in SQLite on this machine. Passwords are hashed with scrypt." },
  { title: "Browser key vault.", body: "Signing and encryption keys are generated as non-extractable Web Crypto keys." },
  { title: "Private by default.", body: "Projects stay in IndexedDB. No cloud upload, no third-party auth." },
];

export default function AuthGate() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);

  const { login, register, busy, error } = useAuth();
  const setView = useAppView((s) => s.setView);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (mode === "login") await login(identifier.trim(), password);
    else await register(username.trim(), email.trim(), password);
  }

  const input =
    "w-full h-12 bg-panel border border-line-strong rounded-[12px] px-4 text-[15px] text-text outline-none focus:border-accent placeholder:text-text-dim/55";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-canvas">
      <div className="min-h-full grid lg:grid-cols-2">
        {/* Left: form */}
        <div className="flex flex-col justify-center px-6 sm:px-10 lg:px-16 xl:px-24 py-10">
          <div className="w-full max-w-[420px] mx-auto lg:mx-0">
            <button
              type="button"
              onClick={() => setView("home")}
              className="inline-flex items-center gap-2 font-display text-[22px] font-bold tracking-[-0.02em] text-text mb-14"
            >
              <span className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
              Framewright
            </button>

            <h1 className="font-display text-[48px] font-bold tracking-[-0.025em] leading-[1.05] text-text">
              {mode === "login" ? "Welcome back." : "Create your account."}
            </h1>
            <p className="mt-3 text-[16px] text-text-dim leading-relaxed">
              {mode === "login"
                ? "Sign in to your local Framewright account."
                : "Local account for Secure Studio. No cloud, no credit card."}
            </p>

            <div className="mt-8 flex items-center gap-4">
              <div className="h-px flex-1 bg-line" />
              <span className="font-mono text-[12px] font-medium tracking-[0.04em] text-text-dim/80">
                {mode === "login" ? "SIGN IN" : "REGISTER"}
              </span>
              <div className="h-px flex-1 bg-line" />
            </div>

            <form onSubmit={submit} className="mt-6 space-y-4">
              {mode === "login" ? (
                <div>
                  <label htmlFor="identifier" className="block text-[14px] font-medium text-text mb-2">Username or email</label>
                  <input id="identifier" name="username" className={input} value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" placeholder="you@example.com" required />
                </div>
              ) : (
                <>
                  <div>
                    <label htmlFor="username" className="block text-[14px] font-medium text-text mb-2">Username</label>
                    <input id="username" name="username" className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" placeholder="yourname" required />
                    <p className="mt-2 text-[13px] text-text-dim">3–32 characters: letters, numbers, - and _</p>
                  </div>
                  <div>
                    <label htmlFor="email" className="block text-[14px] font-medium text-text mb-2">Email</label>
                    <input id="email" name="email" type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" required />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="password" className="block text-[14px] font-medium text-text mb-2">Password</label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPw ? "text" : "password"}
                    className={`${input} pr-16`}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    placeholder={mode === "login" ? "Your password" : "Create a password"}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[12px] text-text-dim hover:text-text px-2 py-1"
                  >
                    {showPw ? "Hide" : "Show"}
                  </button>
                </div>
                {mode === "register" ? <p className="mt-2 text-[13px] text-text-dim">Use 8 or more characters.</p> : null}
              </div>

              <div aria-live="polite">
                {error ? <p className="text-[14px] text-bad leading-relaxed">{error}</p> : null}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-12 rounded-full bg-accent text-[#0e0f11] text-[16px] font-semibold hover:bg-[#f0b72e] transition-colors disabled:opacity-50 disabled:cursor-not-allowed mt-2"
              >
                {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
              </button>
            </form>

            <p className="mt-6 text-[15px] text-text-dim">
              {mode === "login" ? "New to Framewright? " : "Already have an account? "}
              <button
                type="button"
                className="text-accent font-semibold hover:underline"
                onClick={() => { setMode(mode === "login" ? "register" : "login"); setShowPw(false); }}
              >
                {mode === "login" ? "Create an account" : "Sign in"}
              </button>
            </p>

            <button type="button" onClick={() => setView("home")} className="mt-10 inline-flex items-center gap-2 text-[13px] text-text-dim hover:text-text">
              <ArrowLeft size={14} aria-hidden="true" /> Back to projects
            </button>
          </div>
        </div>

        {/* Right: value panel */}
        <div className="hidden lg:flex items-center px-10 xl:px-16 py-10 border-l border-line bg-panel/20">
          <div className="max-w-[520px]">
            <p className="font-mono text-[12px] tracking-[0.06em] text-text-dim mb-5">
              <span className="text-accent">00:01</span> — SECURE STUDIO
            </p>
            <h2 className="font-display text-[42px] font-bold tracking-[-0.025em] leading-[1.1] text-text">
              {mode === "login" ? "Your keys. Your projects." : "Everything stays on this machine."}
              <span className="block text-accent">{mode === "login" ? "This machine." : "Including your keys."}</span>
            </h2>
            <p className="mt-5 text-[16px] text-text-dim leading-relaxed max-w-[440px]">
              {mode === "login"
                ? "Sign back in to access your vault, certificates, signatures, and encrypted packages."
                : "A local account gives you signing, encryption, certificates, and an audit trail — without cloud services."}
            </p>

            <ul className="mt-8 space-y-5">
              {FACTS.map((f) => (
                <li key={f.title} className="flex gap-3">
                  <span className="mt-0.5 w-5 h-5 rounded-full border border-accent/40 flex items-center justify-center shrink-0">
                    <Check size={11} className="text-accent" aria-hidden="true" />
                  </span>
                  <span className="text-[15px] leading-relaxed">
                    <span className="text-text font-medium">{f.title} </span>
                    <span className="text-text-dim">{f.body}</span>
                  </span>
                </li>
              ))}
            </ul>

            <div className="mt-10 rounded-[16px] border border-line bg-panel/50 p-5">
              <p className="font-mono text-[11px] tracking-[0.06em] text-text-dim uppercase">Local by design</p>
              <p className="mt-3 font-display text-[28px] font-bold tracking-[-0.02em] text-text">
                0 <span className="text-[15px] font-normal text-text-dim font-body">cloud uploads</span>
              </p>
              <p className="mt-2 text-[13px] text-text-dim leading-relaxed">
                Private keys are non-extractable. The local CA is a demo trust anchor for this machine.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
