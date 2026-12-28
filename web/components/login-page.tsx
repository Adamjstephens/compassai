"use client";

import { ArrowLeft, ArrowRight, LockKeyhole } from "lucide-react";
import { FormEvent, useState } from "react";
import { signInAccount } from "@/lib/account-auth";

export function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await signInAccount(email, password);
      window.location.assign("/app");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign in.");
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <a className="auth-back" href="/"><ArrowLeft size={15} /> Back to CompassAi</a>
        <div className="auth-heading"><span className="auth-icon"><LockKeyhole size={21} /></span><div><span className="marketing-eyebrow">Welcome back</span><h1>Sign in to CompassAi</h1></div></div>
        <p className="auth-copy">Use the email and password you created for this browser workspace.</p>
        <form className="trial-form auth-form" onSubmit={submit}>
          <label>Email address<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" autoComplete="email" /></label>
          <label>Password<input required type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Your password" autoComplete="current-password" /></label>
          {error && <div className="trial-form-error" role="alert">{error}</div>}
          <button className="primary marketing-button" type="submit" disabled={busy}>{busy ? "Signing in..." : "Sign in"} <ArrowRight size={17} /></button>
        </form>
        <p className="auth-footnote">New to CompassAi? <a href="/#trial">Create a free 12-hour account</a>.</p>
        <p className="auth-local-note">Account sign-in is browser-local in this version. A shared multi-device account system requires connecting a hosted auth provider.</p>
      </section>
    </main>
  );
}
