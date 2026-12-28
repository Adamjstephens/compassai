# CompassAi Deployment Checklist

Use this after the source builds locally. Do not commit real secrets.

## 1. Vercel Web

Render is not used. No Microsoft or Auth.js secrets are required. Each user pastes their own OpenAI API key in CompassAi Settings before processing recordings.

Set the Vercel project root to `compassai/web`.
## 2. Final Checks

Run locally before shipping:

```bash
cd compassai/web
npm run typecheck
npm run build
npm audit
```

Check target env files before applying values:

```bash
python3 compassai/scripts/validate_env.py --target web --env-file compassai/web/.env.production
```
