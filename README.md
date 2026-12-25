<div align="center">

# Episteme

**Catch dead links and hidden course paywalls before learners do.**

Zero-config CLI, GitHub Action, and self-healing learning-path engine powered by **Cheerio DOM parsing** and **Schema.org `isAccessibleForFree`**.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-059669?style=flat&logo=vercel&logoColor=white)](https://episteme-ai-one.vercel.app)
[![CI](https://github.com/SreeNaresh1/episteme-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/SreeNaresh1/episteme-ai/actions/workflows/ci.yml)
[![npm: episteme-check](https://img.shields.io/npm/v/episteme-check?label=npm%20episteme-check&color=cb3837&logo=npm)](https://www.npmjs.com/package/episteme-check)
[![GitHub Action](https://img.shields.io/badge/GitHub%20Action-available-2088FF?logo=githubactions&logoColor=white)](packages/action/README.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

</div>

<p align="center">
  <img src="public/screenshots/demo.gif" alt="Episteme demo: inject a paid Udemy course, run live Cheerio DOM verification, and watch autonomous self-healing swap it for a verified free alternative" width="900" />
</p>

---

## Why Episteme?

"Free" course links rot fast. Pages turn into 404s, switch to "7-day free trial (credit card required)", or quietly lock modules behind subscriptions — and plain HTTP `200 OK` link checkers miss all of it.

Episteme solves this in three ways:
- **`episteme-check` (npm CLI & library)** — inspect any course or tutorial URL in seconds with `npx`
- **GitHub Action** — block dead or paywalled course links in PRs for awesome-lists, docs, and study guides
- **Self-healing web app** — generate strictly time-bounded weekly roadmaps from verified free courseware, detect broken/paid links, and hot-swap verified alternatives with approval-gated calendar sync

---

## Quick Start: CLI (no clone required)

```bash
npx episteme-check https://docs.python.org/3/tutorial/
```

```text
--- Episteme Paywall & Course Inspector ---
URL:            https://docs.python.org/3/tutorial/
Title:          The Python Tutorial — Python 3.15.3 documentation
HTTP Status:    200 OK
Verdict:        ✓ VERIFIED FREE (100% Free / Open Courseware)
Confidence:     95%
Schema.org:     None
-------------------------------------------
```

JSON output for scripts and CI:

```bash
npx episteme-check https://example.com/course --json
```

Or query the live verification API directly:

```bash
curl "https://episteme-ai-one.vercel.app/api/verify-url?url=https://docs.python.org/3/tutorial/"
```

See [`packages/episteme-check`](packages/episteme-check/README.md) for Node.js/TypeScript programmatic usage.

---

## Add to CI (GitHub Action)

Keep awesome-lists, curated roadmaps, and educational repos free of dead links and bait-and-switch paywalls:

```yaml
name: Verify Courseware Links
on: [push, pull_request]

jobs:
  check-links:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: SreeNaresh1/episteme-ai/packages/action@main
        with:
          urls: |
            https://developer.mozilla.org/en-US/
            https://cs50.harvard.edu/x/
            https://docs.python.org/3/tutorial/
          fail-on-paywall: true
```

Outputs a Markdown table in the GitHub Actions Step Summary with HTTP status, verdict, Schema.org metadata, and confidence score. See [`packages/action`](packages/action/README.md) for all inputs and outputs.

---

## What It Detects

| Signal | How Episteme checks it |
| :--- | :--- |
| **Broken / stalled links** | Resilient HTTP fetcher with modern browser headers and `AbortController` timeouts |
| **Schema.org metadata** | Parses `application/ld+json` for `isAccessibleForFree` and zero-price `offers` |
| **Hidden paywalls** | Matches patterns like *"start your free trial"*, *"credit card required"*, *"subscribe to unlock"*, and recurring pricing |
| **Legitimate free access** | Recognizes free-audit markers (*"audit for free"*, *"open courseware"*, *"no credit card required"*) |
| **Trusted open hosts** | Allowlist covering MIT OCW, Harvard CS50, MDN, Python Docs, freeCodeCamp, Kaggle, OpenStax, and more |

---

## Full Web App: Self-Healing Learning Paths

The web app ([episteme-ai-one.vercel.app](https://episteme-ai-one.vercel.app) · [Hugging Face Space](packages/hf-space/README.md)) wraps the verifier into an end-to-end roadmap engine:

1. **Time-bounded planning** — Gemini 2.0 Flash orders topics from an approved free-resource pool to match exact weekly hours (e.g. 5h/week × 26 weeks = 130h), with a deterministic 52-week fallback if no API key is set.
2. **DOM-level verification** — Every link is inspected beyond HTTP `200 OK` using the shared Cheerio + JSON-LD paywall inspector.
3. **Self-healing swaps** — Broken or paywalled links are replaced with topic-matched, live-verified free alternatives and logged with the swap reason.
4. **Approval-gated calendar dispatch** — Proposed enrollments and calendar blocks stay in `pending_approval` behind `UNIQUE(idempotency_key)` until approved, then export as Google Calendar intent links or RFC-5545 `.ics` files.

### Run Locally

```bash
git clone https://github.com/SreeNaresh1/episteme-ai.git
cd episteme-ai
npm install

# Optional: set GEMINI_API_KEY in .env.local for LLM planning
# (Runs with the deterministic fallback curriculum builder without a key)
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Tests & Verification

```bash
npm test                                      # Unit & security tests
node packages/episteme-check/bin/episteme-check.js --self-test
npm run verify:catalog                        # Audit curated catalog URLs
npm run build                                 # Type-check & production build
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | Next.js 16.5 (App Router & Turbopack), React 19, TypeScript 5 |
| **Styling** | Tailwind CSS v4, Lucide Icons |
| **Paywall Engine** | Cheerio 1.2 DOM + Schema.org JSON-LD inspector |
| **LLM Planning** | Google Gemini 2.0 Flash (`@google/generative-ai`) with deterministic fallback |
| **Persistence** | libSQL / Turso (`@libsql/client`) or local SQLite file |
| **Scheduling** | Google Calendar intent URLs & RFC-5545 `.ics` |
| **Observability** | Optional Sentry (`@sentry/nextjs`) |

---

## Project Structure

```text
episteme-ai/
├── packages/
│   ├── episteme-check/    # Published npm CLI & Node.js library
│   ├── action/            # Composite GitHub Action for PR/CI link auditing
│   └── hf-space/          # Gradio Hugging Face Space
├── scripts/               # URL checker & catalog verification scripts
├── src/
│   ├── app/api/           # verify-url, runs, approve, verify, progress, certificates, health
│   └── lib/               # Path generator, link checker, paywall inspector, libSQL db, calendar export
└── tests/                 # Security, inspector, and E2E tests
```

---

## Contributing

Contributions are welcome — especially new paywall heuristics, free-courseware replacements, and bug reports.

- Read [CONTRIBUTING.md](CONTRIBUTING.md)
- Open a [bug report](.github/ISSUE_TEMPLATE/bug_report.md) or [feature request](.github/ISSUE_TEMPLATE/feature_request.md)
- Join [Discussions](https://github.com/SreeNaresh1/episteme-ai/discussions)

If `episteme-check` or the GitHub Action saves you time, a ⭐ helps others find it.

## License

Code is licensed under the [MIT License](LICENSE). External course syllabi and trademarks belong to their respective institutions.
