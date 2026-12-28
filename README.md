# CompassAi

CompassAi is a browser-based conversation intelligence SaaS for growing sales teams. It turns uploaded calls into searchable transcripts, evidence-backed coaching, and practical next steps:

- Next.js web UI for Vercel
- Vercel-only browser processing with local job/report storage
- Public SaaS landing page with a 12-hour free trial signup
- Browser-local trial workspace and job history
- Bring-your-own OpenAI API key for transcription and QA
- Browser-local jobs, reports, and coaching context, with optional backend storage only if added later

## Analysis Modes

- **Conversation insights** evaluates calls with a universal coaching workflow. It detects likely objection windows locally, sends only those windows plus the call ending for strict structured analysis, validates every returned quote against the transcript, and suppresses booked, transferred, callback, disqualified, no-contact, incomplete, or uncertain calls.
- Missed-opportunity findings, review statuses, coaching status, reviewer notes, analysis version, prompt version, model, and cache key are stored with the call in browser storage.
- Reports remain separated by call and grouped by agent.

## Security Defaults

- Users paste their own OpenAI API key in Settings on first use.
- The OpenAI key is saved in the user's browser local storage and used directly from the browser only when processing recordings.
- CompassAi does not require or store a server-owned OpenAI key.
- Uploaded audio is processed from the browser and is not stored by CompassAi.
- Diagnostic reports omit full transcripts and uploaded audio contents.
- No Microsoft SSO is required; trial details, jobs, and reports are stored only in the user's browser.

## Free trial

Visitors start the product from the landing page by entering an email address, phone number, company name, and field of business. The browser creates a 12-hour trial workspace and routes the visitor into the app. No credit card is required.

Visitors can return through `/login` with the email and password created during signup. The current implementation is intentionally browser-local: accounts are not yet synchronized across browsers or devices. Connect a hosted auth provider and database before treating this as production identity management.

## Local Development

Web:

```bash
cd compassai/web
npm install
cp .env.example .env.local
npm run dev
```

Validation:

```bash
npm run typecheck
npm test
npm run build
```

For real development, replace placeholder env values before running the web app.

## Deployment

Use [DEPLOYMENT.md](DEPLOYMENT.md) for the full Vercel launch checklist, secret generation, env validation, and browser smoke test.

No authentication environment variables are required for the web shell. Render is not used for this Vercel-only version.
