# 🚀 Episteme AI — Live Deployment & Free Production Guide

This guide details how to run **Episteme AI** in production for **$0/month** (no credit card required) with persistent database storage.

---

## ☁️ Recommended Free Production Stack: Vercel Hobby + Turso Starter ($0/mo)

Both platforms offer permanent free tiers without requiring a credit card, and avoid ephemeral `/tmp` database wipes on serverless cold starts.

### Step 1: Create a Free Persistent Turso Database
1. Sign up at [turso.tech](https://turso.tech) (Free Starter tier: 5 GB storage, 500M row reads/mo).
2. Create a database (e.g., `episteme-prod`) and copy:
   - `TURSO_DATABASE_URL` (`libsql://...`)
   - `TURSO_AUTH_TOKEN`

### Step 2: Deploy to Vercel (Free Hobby)
1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com) with **Root Directory** set to `.` (repository root).
3. Add these Environment Variables in Vercel:
   - `TURSO_DATABASE_URL` = your Turso `libsql://...` URL
   - `TURSO_AUTH_TOKEN` = your Turso auth token
   - `SESSION_SECRET` = any 32+ character random secret (keeps user sessions valid across cold starts)
   - `GEMINI_API_KEY` = *(optional)* Google Gemini API key (uses deterministic 52-week builder if omitted)
   - `EPISTEME_ADMIN_KEY` = *(optional)* 12+ character admin key to gate `/api/testcases` and `/api/organizer-audit`
   - `ENABLE_DEMO_TOOLS` = `false` (keep `false` in production; set `true` only for public demo showcases)
4. Deploy! Schema tables and indexes initialize automatically on first request, and long-running endpoints (`/api/runs`, `/api/runs/[id]/verify`, `/api/testcases`, `/api/organizer-audit`) set `maxDuration = 60`.

---

## 🐳 Self-Hosted Containerized Deployment (Docker & Docker Compose)

If you prefer a single-node VPS or local server using local SQLite WAL persistence:

```bash
# Build and start from repo root (or inside ./app)
docker compose up -d --build
```

When `TURSO_DATABASE_URL` is omitted, Episteme AI automatically uses local SQLite WAL at `/app/data/learningpath.db` (persisted via the `sqlite_data` Docker volume).

### Health Check
```bash
curl http://localhost:3000/api/health
```

---

## 🔒 Production Security & Operational Controls
- **Persistent Multi-Backend SQLite:** Uses `@libsql/client` — remote `TURSO_DATABASE_URL` in serverless production and local WAL `file:` SQLite in development/Docker.
- **SSRF & Redirect Guard:** Validates public HTTP/HTTPS targets via DNS resolution (`assertPublicHttpUrl`) and manual redirect hop inspection (`safeFetch`), blocking loopback, RFC1918, IPv6 private, and cloud metadata IPs.
- **Session Isolation & Endpoint Guards:** Signed `HttpOnly` session cookies (`episteme_sid`) isolate user runs; demo/test mutation routes (`/api/testcases`, `/api/organizer-audit`, `/api/runs/[id]/inject-demo`, `complete_all`) are restricted in `NODE_ENV=production` unless `ENABLE_DEMO_TOOLS=true` or `EPISTEME_ADMIN_KEY` is provided.
- **Rate Limiting & Safe Errors:** Turso/libSQL-backed distributed per-IP rate limits protect LLM generation, link crawling, workspace sync, and audit endpoints across serverless instances; production 500 errors return correlation `request_id`s without internal stack traces.
- **External Error Alerting & Uptime Monitoring:** Set `SENTRY_DSN` (Sentry free tier) and/or `ALERT_WEBHOOK_URL` (Discord/Slack/Better Stack webhook) to receive production error alerts. Point a free UptimeRobot or Better Stack monitor at `GET /api/health`.
- **Cross-Device Workspace Sync:** Users can transfer saved roadmaps across devices via single-use 24-hour sync codes (`POST /api/session/sync`) without requiring external OAuth setup.
- **Security Headers & Non-Root Container:** Configured via `next.config.ts` headers and `standalone` non-root Docker build with writable `/app/data` ownership.
- **Environment Variables:** See [`.env.example`](.env.example).
