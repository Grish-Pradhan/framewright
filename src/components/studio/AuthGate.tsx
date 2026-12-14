/**
 * Sign-in / registration gate for the Security Studio.
 *
 * The password is sent once over the local API; the server answers with an
 * `HttpOnly` cookie.  Nothing about the session is stored in JavaScript.
 */

import { useState } from "react";
import { ArrowLeft, HardDrive, KeyRound, ShieldCheck } from "lucide-react";
import { useAuth } from "../../lib/security/authStore";
import { useAppView } from "../../lib/security/appView";
import { Btn, Card, Field, Input, Notice, PageHeader } from "./ui";

const HIGHLIGHTS: { icon: typeof KeyRound; text: string }[] = [
  { icon: KeyRound, text: "Keys stay in this browser" },
  { icon: ShieldCheck, text: "Sign · encrypt · verify" },
  { icon: HardDrive, text: "100% local, no cloud" },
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
    <div className="h-full flex items-center justify-center overflow-y-auto py-8">
      {/* ambient glow behind the card */}
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(45% 35% at 50% 42%, rgba(139,92,246,0.16) 0%, rgba(245,184,75,0.05) 45%, transparent 70%)",
        }}
      />
      <div className="w-[420px] max-w-[92vw] relative">
        <button
          type="button"
          onClick={() => setView("home")}
          className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text mb-4 mx-auto px-2 py-1 rounded-md hover:bg-panel-raised"
          title="Back to the Framewright dashboard"
        >
          <ArrowLeft size={13} />
          Dashboard
        </button>
        <div className="flex items-center gap-3 mb-4 justify-center">
          <div className="w-11 h-11 rounded-xl bg-accent/15 border border-accent/40 flex items-center justify-center shadow-lg shadow-accent/20">
            <ShieldCheck size={22} className="text-accent" />
          </div>
          <div>
            <p className="font-display font-semibold text-base tracking-tight">Framewright Secure Studio</p>
            <p className="text-[11px] text-text-dim">Local PKI · signing · encryption · verified footage</p>
          </div>
        </div>

        <div className="flex justify-center gap-1.5 mb-4 flex-wrap">
          {HIGHLIGHTS.map(({ icon: Icon, text }) => (
            <span
              key={text}
              className="inline-flex items-center gap-1.5 text-[10px] text-text-dim px-2.5 py-1 rounded-full border border-line bg-panel-raised"
            >
              <Icon size={11} className="text-signal" />
              {text}
            </span>
          ))}
        </div>

        <Card>
          <PageHeader
            title={mode === "login" ? "Sign in" : "Create an account"}
            subtitle="Accounts live in the local database only — no cloud services are involved."
          />

          <form onSubmit={submit} className="space-y-3">
            {mode === "login" ? (
              <Field label="Username or email">
                <Input
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  required
                />
              </Field>
            ) : (
              <>
                <Field label="Username" hint="3–32 characters: letters, numbers, - and _">
                  <Input value={username} onChange={(e) => setUsername(e.target.value)} required />
                </Field>
                <Field label="Email">
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </Field>
              </>
            )}
            <Field label="Password" hint={mode === "register" ? "At least 8 characters." : undefined}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
              />
            </Field>

            {error ? <Notice tone="bad">{error}</Notice> : null}

            <Btn variant="primary" className="w-full" loading={busy} type="submit">
              {mode === "login" ? "Sign in" : "Create account"}
            </Btn>
          </form>

          <button
            type="button"
            className="w-full text-center text-xs text-text-dim hover:text-text mt-3"
            onClick={() => setMode(mode === "login" ? "register" : "login")}
          >
            {mode === "login" ? "Need an account? Register →" : "Already registered? Sign in →"}
          </button>
        </Card>

        <p className="text-[10px] text-text-dim/70 text-center mt-3 leading-relaxed">
          The local certificate authority is a <em>demonstration</em> trust anchor for this machine — it does not
          establish globally trusted identities.
        </p>
      </div>
    </div>
  );
}
