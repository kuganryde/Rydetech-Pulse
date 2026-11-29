# Rydetech Pulse

Live audience interaction by **RYDETECH GLOBAL ENTERPRISE** ([rydetechglobal.com](https://rydetechglobal.com)): polls, timed quizzes with a leaderboard, word clouds, rating meters and upvoted Q&A, with one-click QR join and Three.js animated results. Built for Gen AI classrooms, workshops and events.

- **Presenters**: create, edit, publish and share in three steps. Start from the Gen AI template or a blank session, press *Publish & share*, show the QR code.
- **Participants**: scan the QR (or type the 6-digit code), optionally enter a name, and answer. No signup, no app.
- **Results**: animate live on the presenter screen in 3D (bars, a spring-loaded rating gauge, a floating word cloud) with a text equivalent for screen readers and a 2D fallback without WebGL.

## Run it

```bash
npm ci
npm run dev            # http://localhost:5173
npm test               # unit tests (Vitest)
npm run build && npm run test:e2e   # end-to-end tests (Playwright)
npm run build:artifact # single-file demo build (dist-artifact/rydetech-pulse.html)
```

## Two realtime modes

| Mode | Set with | Reaches | Use for |
|---|---|---|---|
| `local` (default) | nothing | Tabs of the same browser (BroadcastChannel) | Demos, rehearsals, offline, E2E tests |
| `supabase` | `VITE_TRANSPORT=supabase` + `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` | Any phone, anywhere | Real classes and events |

Both modes share the same validation, rate limiting and UI. Only the transport changes (`src/transport/`).

### Going live for real audiences (multi-device)

1. Create a Supabase project. Enable **Anonymous sign-ins** (Auth → Providers) and turn on Cloudflare Turnstile CAPTCHA for sign-ups to stop bot floods. Set Auth rate limits.
2. Apply `supabase/migrations/0001_init.sql` (`supabase db push`). This creates the `events` table with owner-only RLS and the Realtime Authorization policies.
3. In Realtime settings, **disable public channel access** so only private, policy-checked channels work.
4. Create a Vercel project from this repo. Set `VITE_TRANSPORT`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (publishable key only) and `VITE_PUBLIC_URL` (for example `https://pulse.rydetechglobal.com/`).
5. Add repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `SUPABASE_DB_URL` and protect the `production` environment with required reviewers. Merges to `main` then deploy automatically after CI.
6. Presenter sign-in (email magic link or SSO) is the next feature to add before production. In the current build presenter decks live in the presenter's browser.

The Supabase transport is written against supabase-js v2 Realtime Authorization but has **not yet been run against a live project**. Run the E2E suite against a staging project before the first real event.

## Architecture (C4, condensed)

**Context.** Presenter (laptop + projector) and participants (phones) use the Pulse web app. In production, Supabase provides anonymous auth, Realtime broadcast and Postgres; Vercel serves the static app from its edge CDN.

**Containers.**
- *Web app* (Vite + TypeScript, no framework): presenter studio, presenter stage, participant view. Three.js is lazy-loaded only on the presenter stage, so phones download about 55 KB gzipped.
- *Realtime* (Supabase private channels): `pulse:<code>:snap` (owner sends, audience receives), `pulse:<code>:act` (audience sends, owner receives), `pulse:<code>:ack:<uid>`.
- *Database* (Postgres): `events` with RLS.

**Components.** `core/` is pure and fully unit tested: zod schemas, `applyAction` (the only way state changes), aggregation, sanitising, rate limiting. `app/host.ts` is the authority on the presenter screen. `transport/` is swappable. `ui/` renders with a tiny `h()` builder that cannot emit raw HTML. `viz/stage3d.ts` is the Three.js scene.

**Authority model.** The presenter screen is the single writer of results. Phones send requests, the host validates, rate-limits and applies them, then broadcasts an aggregate-only snapshot. Raw answers never reach other participants.

## Security and threat model

| Threat | Mitigation |
|---|---|
| XSS through questions, names, Q&A, word cloud | All user text rendered with `textContent` or canvas `fillText`; `h()` refuses `on*` attributes and `javascript:` URLs; ESLint bans `innerHTML`/`outerHTML`/`insertAdjacentHTML`; E2E test injects payloads and asserts nothing executes; strict CSP with no inline script in production. |
| Forged results or answers | Realtime Authorization: only the event owner can publish snapshots; participants can only send actions. Every action is zod-validated and applied server-of-truth side. |
| Spam and flooding | Per-participant token bucket (10 burst, 3/s) plus a room-wide ceiling on the host; client bucket for instant feedback; caps on Q&A per person (5), words per person (3), participants (2,000), Q&A items (500); duplicate rejection; Supabase Auth rate limits and CAPTCHA in production. |
| Quiz cheating via devtools | Correct answer is stripped from the public snapshot until the presenter reveals it; quiz answers are final and time-limited on the host. |
| Spoofed or abusive text | NFKC normalisation, removal of control, zero-width and bidi override characters, length caps, mild profanity masking, presenter moderation (hide, mark answered). |
| Guessable codes / ids | `crypto.getRandomValues` with rejection sampling; codes only resolve while live. |
| Secret leakage | Only the publishable anon key is ever in the client; `.env*` ignored; gitleaks in CI. |
| Supply chain | Exact-pinned dependencies, `npm ci --ignore-scripts`, `npm audit` on production deps (0 known), CycloneDX SBOM, Dependabot, CodeQL `security-extended`, CI check for hidden Unicode. |
| Clickjacking / transport | `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS, `nosniff`, restrictive Permissions-Policy (vercel.json). |

Privacy: participants are anonymous by default (random per-browser id, optional nickname). No emails, phone numbers or tracking.

Known gaps: two moderate advisories in dev-only tooling (Vitest mocker, a typescript-eslint transitive) remain until upstream releases; presenter accounts are not yet implemented.

## CI/CD

- `ci.yml`: hidden-Unicode check, ESLint, typecheck, Vitest, build, Playwright E2E, `npm audit`, SBOM, gitleaks.
- `codeql.yml`: weekly and per-PR static analysis.
- `deploy.yml`: after CI passes on `main`, applies DB migrations then deploys to Vercel, both behind a protected `production` environment.

## Accessibility

Keyboard operable throughout (presenter: arrow keys to move, `R` reveal, `Q` QR), visible focus rings, skip link, ARIA radio groups for answers, live regions for status and results, text equivalents for every 3D view, `prefers-reduced-motion` respected (no sway, values snap), light and dark themes, 44px+ touch targets.
