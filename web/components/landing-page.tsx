"use client";

import { ArrowRight, BarChart3, Check, Clock3, FileAudio, ShieldCheck, Sparkles } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { currentAccount, registerAccount, type CompassAccount } from "@/lib/account-auth";

export function LandingPage() {
  const [account, setAccount] = useState<CompassAccount | null>(null);
  const [form, setForm] = useState({ email: "", phone: "", company: "", business: "", password: "" });
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setAccount(currentAccount());
  }, []);

  function startTrial(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    if (form.password.length < 8) {
      setFormError("Use a password with at least 8 characters.");
      return;
    }
    registerAccount(form)
      .then(() => window.location.assign("/app"))
      .catch((error: unknown) => setFormError(error instanceof Error ? error.message : "Could not create your account."));
  }

  return (
    <div className="marketing-site">
      <header className="marketing-nav">
        <a className="marketing-brand" href="/" aria-label="CompassAi home">
          <img src="/logo512.png" alt="" />
          <span>Compass<span>Ai</span></span>
        </a>
        <div className="marketing-nav-actions">
          <a href="#how-it-works">How it works</a>
          <a href="/login">Sign in</a>
          <a href="#trial" className="nav-cta">Start free trial <ArrowRight size={16} /></a>
        </div>
      </header>

      <main>
        <section className="marketing-hero">
          <div className="hero-copy">
            <span className="marketing-eyebrow"><Sparkles size={16} /> AI-powered call QA for busy sales teams</span>
            <h1>Turn every call into a clear next step.</h1>
            <p>Upload hours of representative-customer calls. CompassAi builds the transcripts, identifies the client, runs each conversation against the right scorecard, and gives management a review-ready report in minutes.</p>
            <div className="hero-actions">
              <a className="primary marketing-button" href="#trial">Start your 12-hour free trial <ArrowRight size={17} /></a>
              <span className="hero-note"><ShieldCheck size={16} /> No credit card required</span>
            </div>
            <div className="hero-proof"><span><Check size={15} /> Upload hours at once</span><span><Check size={15} /> Transcript + client scorecard</span><span><Check size={15} /> Cost-effective AI review</span></div>
          </div>
          <div className="hero-product-card" aria-label="CompassAi product preview">
            <div className="preview-top"><span className="preview-dot" /> <span>Live call workspace</span><span className="preview-live">Ready</span></div>
            <div className="preview-score"><div><span>Audio processed</span><strong>48.6h</strong></div><div><span>Calls analyzed</span><strong>365</strong></div><div><span>Manager hours saved</span><strong>≈38h</strong></div></div>
            <div className="preview-chart"><span className="chart-label">Opportunity signals</span><div className="chart-bars"><i style={{ height: "38%" }} /><i style={{ height: "62%" }} /><i style={{ height: "48%" }} /><i style={{ height: "82%" }} /><i style={{ height: "70%" }} /><i style={{ height: "94%" }} /><i style={{ height: "76%" }} /></div></div>
            <div className="preview-row"><span className="preview-icon"><FileAudio size={16} /></span><div><strong>Call_0428.mp3</strong><small>Transcript ready · 18:42</small></div><span className="preview-pill">Reviewed</span></div>
            <div className="preview-row"><span className="preview-icon purple"><BarChart3 size={16} /></span><div><strong>Next best action found</strong><small>Customer asked about timing</small></div><span className="preview-pill amber">Coach</span></div>
            <div className="preview-footnote">Illustrative workload: 8-minute average calls, with full-call listening replaced by focused transcript and scorecard validation.</div>
          </div>
        </section>

        <section className="marketing-section feature-section" id="how-it-works">
          <div className="section-intro"><span className="marketing-eyebrow">Built for practical momentum</span><h2>Less listening. More leading.</h2><p>Give managers back hours of manual listening and a focused view of what happened on every call.</p></div>
          <div className="feature-grid">
            <article><span className="feature-icon teal"><FileAudio size={20} /></span><h3>Upload hours, not one call at a time</h3><p>Batch-upload a call history from your representatives and let CompassAi work through it while management focuses on the team.</p></article>
            <article><span className="feature-icon blue"><BarChart3 size={20} /></span><h3>Transcribe and identify automatically</h3><p>Audio becomes a searchable transcript, and each conversation is matched to the client or workflow it belongs to.</p></article>
            <article><span className="feature-icon purple"><ShieldCheck size={20} /></span><h3>Score every call consistently</h3><p>Run each transcript against the right client scorecard and return evidence-backed QA results without hours of manual review.</p></article>
          </div>
        </section>

        <section className="marketing-section trial-section" id="trial">
          <div className="trial-copy"><span className="marketing-eyebrow"><Clock3 size={16} /> 12-hour free trial</span><h2>See how many hours your team can get back.</h2><p>Tell us a little about your team, upload a batch of calls, and see the full transcript-to-scorecard workflow for yourself.</p><ul><li><Check size={17} /> Full access for 12 hours</li><li><Check size={17} /> Upload a batch of representative calls</li><li><Check size={17} /> No credit card or contract</li></ul></div>
          <form className="trial-form" onSubmit={startTrial}>
            <div className="form-heading"><span>Start your free trial</span><small>About 30 seconds</small></div>
            <label>Email address<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@company.com" /></label>
            <label>Phone number<input required type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="(555) 123-4567" /></label>
            <label>Company name<input required value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} placeholder="Acme Home Services" /></label>
            <label>Field of business<input required value={form.business} onChange={(event) => setForm({ ...form, business: event.target.value })} placeholder="Home improvement, insurance, SaaS..." /></label>
            <label>Password<input required minLength={8} type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 8 characters" autoComplete="new-password" /></label>
            {formError && <div className="trial-form-error" role="alert">{formError}</div>}
            <button className="primary marketing-button" type="submit">Create my free workspace <ArrowRight size={17} /></button>
            <small className="form-fine-print">By creating an account, you agree to use CompassAi responsibly. Account and trial information stays in the browser where you sign up.</small>
          </form>
        </section>

        <section className="marketing-bottom-cta"><h2>Give your managers hours back.</h2><a className="primary marketing-button" href="#trial">Start free <ArrowRight size={17} /></a></section>
      </main>
      {account && <a className="existing-trial" href="/app">Signed in as {account.email} · Continue <ArrowRight size={15} /></a>}
    </div>
  );
}
