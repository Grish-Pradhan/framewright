/**
 * Sign-in / registration gate for the Security Studio.
 *
 * The password is sent once over the local API; the server answers with an
 * `HttpOnly` cookie.  Nothing about the session is stored in JavaScript.
 */

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "../../lib/security/authStore";
import { Btn, Card, Field, Input, Notice, PageHeader } from "./ui";

export default function AuthGate() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const { login, register, busy, error } = useAuth();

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
      <div className="w-[400px] max-w-[92vw]">
        <div className="flex items-center gap-2.5 mb-4 justify-center">
          <div className="w-9 h-9 rounded-lg bg-accent/15 border border-accent/40 flex items-center justify-center">
            <ShieldCheck size={18} className="text-accent" />
          </div>
          <div>
            <p className="font-display font-semibold text-[15px] tracking-tight">Framewright Secure Studio</p>
            <p className="text-[11px] text-text-dim">Local PKI · signing · encryption</p>
          </div>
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
