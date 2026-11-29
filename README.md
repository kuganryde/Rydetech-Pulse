<p align="center">
  <img src="docs/media/banner.svg" alt="Rydetech Pulse by RYDETECH GLOBAL ENTERPRISE: polls, quizzes, word clouds, ratings and Q&A" width="100%">
</p>

<p align="center">
  <a href="https://github.com/kuganryde/Rydetech-Pulse/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/kuganryde/Rydetech-Pulse/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/kuganryde/Rydetech-Pulse/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/kuganryde/Rydetech-Pulse/actions/workflows/codeql.yml/badge.svg"></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-4fe3c1?style=flat-square&labelColor=0a1418">
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-r187-ff7a45?style=flat-square&labelColor=0a1418">
  <img alt="Realtime" src="https://img.shields.io/badge/Realtime-Supabase-4fe3c1?style=flat-square&labelColor=0a1418">
  <img alt="No signup" src="https://img.shields.io/badge/participants-no%20signup-ffc94d?style=flat-square&labelColor=0a1418">
  <img alt="Accessible" src="https://img.shields.io/badge/a11y-keyboard%20%7C%20screen%20reader%20%7C%20reduced%20motion-59b8ff?style=flat-square&labelColor=0a1418">
</p>

<p align="center"><b>Turn every Gen AI class into a live conversation.</b><br>
Build a session in minutes, show the QR code, and watch answers animate in 3D as your audience responds from their phones.<br>
By <a href="https://rydetechglobal.com">RYDETECH GLOBAL ENTERPRISE</a>.</p>

---

## See it move

<table>
  <tr>
    <td width="50%"><img src="docs/media/poll.gif" alt="Poll results rising as 3D bars while answers arrive"><br><sub><b>Poll</b> · 3D bars rise with particle bursts as votes land</sub></td>
    <td width="50%"><img src="docs/media/quiz.gif" alt="Quiz results with the correct answer revealed and glowing"><br><sub><b>Quiz</b> · timed, scored, answer hidden from phones until you reveal it</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/rating.gif" alt="Rating meter needle springing to the average score"><br><sub><b>Rating meter</b> · spring-loaded needle settles on the live average</sub></td>
    <td><img src="docs/media/wordcloud.gif" alt="Word cloud of answers floating in 3D, popular words growing"><br><sub><b>Word cloud</b> · popular answers grow and drift to the centre</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="62%"><img src="docs/media/studio.png" alt="Presenter studio with question list and quiz editor"><br><sub><b>Studio</b> · create, edit, reorder, mark correct answers, then Publish &amp; share</sub></td>
    <td width="38%"><img src="docs/media/phone.png" alt="Participant phone view voting in a poll with live results"><br><sub><b>Phone</b> · scan, tap, done. No app, no account</sub></td>
  </tr>
</table>

## What you get

| | |
|---|---|
| 📊 **Poll** | Multiple choice with live 3D bars |
| 🧠 **Quiz** | Timer, speed bonus scoring, leaderboard, answer reveal |
| ☁️ **Word cloud** | Up to 3 short answers each, cleaned and de-duplicated |
| 🎚️ **Rating meter** | 1–5 or 1–10 animated gauge with distribution |
| 🙋 **Q&amp;A** | Audience asks and upvotes; presenter hides or marks answered |
| 🔗 **Join** | 6-digit code + QR code + copy link, one tap from a phone camera |
| 🎨 **Brand** | RYDETECH GLOBAL look in dark and light themes |

**Presenter flow:** Start from the Gen AI template (or blank) → edit → **Publish &amp; share** → **Start presenting**. Keyboard: `←` `→` move, `R` reveal, `Q` big QR.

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
5. Add the repository secret `SUPABASE_DB_URL` and protect the `production` environment with required reviewers. The Vercel Git integration deploys every merge to `main`; migrations run after CI passes.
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
- `deploy.yml`: after CI passes on `main`, applies DB migrations behind the protected `production` environment (skipped with a notice until `SUPABASE_DB_URL` is set).
- Vercel Git integration: preview deploy per PR, production deploy on `main`.

## Accessibility

Keyboard operable throughout (presenter: arrow keys to move, `R` reveal, `Q` QR), visible focus rings, skip link, ARIA radio groups for answers, live regions for status and results, text equivalents for every 3D view, `prefers-reduced-motion` respected (no sway, values snap), light and dark themes, 44px+ touch targets.
