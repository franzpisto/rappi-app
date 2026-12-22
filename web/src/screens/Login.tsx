import { useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { Notice } from "../components/Notice";

// Magic link only. No signup: shouldCreateUser is false, so unknown addresses get no account.
export function Login() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (err && err.status !== 400 && err.status !== 422) {
      setError("Invio non riuscito. Riprova tra poco.");
      return;
    }
    // Same answer whether or not the address is allowed, so the form does not reveal accounts.
    setSent(true);
  }

  return (
    <main className="login">
      <h1 className="brand">rappi</h1>
      <p className="muted">Accedi con un link inviato via email.</p>
      {sent ? (
        <Notice kind="success">Se l'indirizzo è abilitato, riceverai a breve un link di accesso. Apri il link da questo dispositivo.</Notice>
      ) : (
        <form className="card stack" onSubmit={submit}>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </label>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <button className="btn btn-primary" type="submit" disabled={busy || email.trim() === ""}>
            {busy ? "Invio in corso..." : "Invia link di accesso"}
          </button>
        </form>
      )}
    </main>
  );
}
