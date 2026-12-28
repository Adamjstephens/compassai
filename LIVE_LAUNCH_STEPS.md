# CompassAi Live Launch Steps

CompassAi is now Vercel-only. Render, Render Postgres, R2, and a server-owned OpenAI API key are not used.

## Step 1. Vercel Environment

No authentication environment variables are required. Do not add `OPENAI_API_KEY`, `DATABASE_URL`, `COMPASSAI_API_URL`, or `COMPASSAI_JWT_SECRET`. Users paste their own OpenAI API key in CompassAi Settings on first use.

## Step 2. Vercel Frontend

Vercel project settings:

- Root directory: `web`
- Framework preset: Next.js
- Build command: `npm run build`

After Vercel deploys, copy the live site URL. It will look like:

```text
https://<vercel-project>.vercel.app
```

## Step 3. Final Smoke Tests

- Open the Vercel site.
- Open `/app` directly; no account sign-in is required.
- Confirm Scorecards includes Feldco, Bachmans, KQR, Pella, and RbA/QWD.
- Open Settings and paste an OpenAI API key for the browser you are testing with.
- Upload one short test call under about 24 MB.
- Confirm a QA result appears, or a copyable diagnostic report appears if browser/OpenAI CORS blocks direct calls.
- Edit one qualifier and save.
- Generate an HTML report.
