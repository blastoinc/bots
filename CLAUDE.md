# Blasto Bots

@AGENTS.md

Read [`spec/service.json`](spec/service.json) before making any change; it is the service and cross-repo contract.

Collaboration rules (details in `AGENTS.md`): users are tenant-isolated by default, `system_wide` bot scope is opt-in only, shared spaces label humans and bots with scoped permissions, bot activity and marks in Blasto Vibe are attributed, setup includes an architecture walkthrough, and email uses Cloudflare Email Sending with user preferences.

## Internationalization

- Follow `spec/i18n.json` on every PR. Put all user-facing copy in both `src/i18n/locales/en.json` and `es.json`. Keep keys and placeholders identical and translations nonempty.
- Use the shared locale and date/time helpers in `src/i18n` for English and Spanish. Never display raw ISO dates, hardcoded English dates or fixed US clocks.
- Preserve language negotiation and additive API compatibility. Run `npm test` and require the i18n parity and date/time checks to pass.

## Help & Docs

- Update frozen articles in both locale catalogs with each feature. Keep IDs in `src/help.ts` stable so citations open the same topic across languages.
- Use the authenticated workspace connection for Blasto Core help. Retrieve only bundled Blasto Bots articles and preserve localized excerpts when AI is unavailable.
- Keep chat history isolated by user and workspace in sessionStorage. Preserve `#help/docs`, `#help/assistant` and their `?help=` equivalents.

## Native runtime and billing

Keep Worker and Node requests and alarms behind the shared authorization in
`src/runtime.ts`. Local HTTP requires explicit loopback mode. Preserve signed
manifest verification, suspended customer data and v1 workspace licensing.
Keep native imports out of the Worker graph and guard SQLite tests by feature
availability. See [Self-hosting](docs/self-hosting.md) for deployment details.

## Compiled-only distribution

Ship customers only bundled, minified output: the Worker bundle and the Docker image's `server.mjs`. Never include raw source, TypeScript or source maps. Keep `minify: true` and `upload_source_maps: false` in `wrangler.jsonc`, deploy with `--minify`, and copy only `server.mjs` from the build stage into the Docker runtime stage. CI enforces this with `scripts/verify-compiled.mjs`. Never weaken or skip that check.

## Trust & Guardrails

Follow Blasto Core `spec/trust-guardrails.blasto.json` v1. Check each workspace capability independently. Keep leases server-side, scoped to one bot, task and action. Never forward principal overrides. Use Core routes directly for Core operations and require an allowed commit before downstream effects. Preserve the exact request for an approved retry. Never retry an ambiguous dispatch. Keep previews redacted, and localize errors by code in both catalogs.

## Invite-only signup

Keep BlastoSpec v5 discovery flags `invite_only_signup` and `waitlist_enabled` synchronized with the Worker. Redeem invites through Blasto Admin only for initial owner creation. Preserve existing login and recovery flows. Limit public signup CORS to the two waitlist routes. Use `BLASTO_INVITE_CODES` only in offline tests.

Set `BLASTO_INVITE_SERVICE_SECRET` as a Worker secret with the same value in Blasto Bots and Blasto Admin. Only send it server-side as `X-Blasto-Service-Secret` on invite redemption. Omit browser `Origin` and `Sec-Fetch-Mode` headers and keep redirects manual.

## Core safety

Open-source [core-safety](https://github.com/blastoinc/core-safety) is always on in front of every Blasto Core deployment. It runs in enforce mode, blocks serious public safety harms (S1-S7) and fails closed on content requests. It screens bot chats, room messages and connector prompts. Core’s HTTP `403` envelope includes the code `safety_blocked`, a category and a plain-language reason. For an S4 crisis, show the caring `safe_response` with crisis resources.
