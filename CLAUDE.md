# Blasto Bots

@AGENTS.md

Read [`spec/service.json`](spec/service.json) before making any change; it is the service and cross-repo contract.

Collaboration rules (details in `AGENTS.md`): users are tenant-isolated by default, `system_wide` bot scope is opt-in only, shared spaces label humans and bots with scoped permissions, bot activity and marks in Blasto Vibe are attributed, setup includes an architecture walkthrough, and email uses Cloudflare Email Sending with user preferences.

## Scheduled tasks

Follow [spec/schedules.blasto.json](spec/schedules.blasto.json). Blasto Core owns scheduling and dispatch. Use the authenticated workspace identity, verify schedule ownership and job provenance, and deduplicate chat delivery by run ID.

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

## Trust & Guardrails

Follow Blasto Core `spec/trust-guardrails.blasto.json` v1. Check each workspace capability independently. Keep leases server-side, scoped to one bot, task and action. Never forward principal overrides. Use Core routes directly for Core operations and require an allowed commit before downstream effects. Preserve the exact request for an approved retry. Never retry an ambiguous dispatch. Keep previews redacted, and localize errors by code in both catalogs.

## Invite-only signup

Keep BlastoSpec v5 discovery flags `invite_only_signup` and `waitlist_enabled` synchronized with the Worker. Redeem invites through Blasto Admin only for initial owner creation. Preserve existing login and recovery flows. Limit public signup CORS to the two waitlist routes. Use `BLASTO_INVITE_CODES` only in offline tests.

Set `BLASTO_INVITE_SERVICE_SECRET` as a Worker secret with the same value in Blasto Bots and Blasto Admin. Only send it server-side as `X-Blasto-Service-Secret` on invite redemption. Omit browser `Origin` and `Sec-Fetch-Mode` headers and keep redirects manual.
