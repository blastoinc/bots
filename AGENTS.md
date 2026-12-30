# Blasto Bots: agent guide

Cloudflare Worker with its business rules in Blasto (`blasto/`) and a thin TypeScript bridge (`src/`). Applies to Claude Code, Codex and all coding agents.

## Rules

1. **Read `spec/service.blastospec` before any change.**
2. **Keep contracts backward compatible.** Preserve every `provides`/`consumes` entry. Add only optional or additive fields with sensible defaults. Never remove or break an endpoint or response shape: un-updated Flutter apps must keep working.
3. **Update the spec in the same PR** as any API, contract, capability, storage-rule or invariant change, then validate it (below). Endpoints noted `Planned:` do not exist yet; update the note when you ship one.
4. **Keep mobile in sync.** When features or APIs change, `blastoinc/vibe-mobile` and `blastoinc/bots-mobile` must match `blastoinc/vibe` and `blastoinc/bots`.
5. **Brand as Blasto:** Blasto, Blasto Core, Blasto Vibe, Blasto Bots, Blasto Inc, `blastoinc`, `blasto.dev`. Never personal GitHub handles or legacy branding in user-facing surfaces, UIs, docs, specs or agent guides. Existing connection identifiers are compatibility surface: do not rename them unasked.
6. **Standing rules:**
   - Write clean, minimal code; no bloat or unrequested refactoring.
   - Never commit secrets.
   - Never run Playwright or browser smoke tests locally; rely on GitHub Actions CI.
   - Work on a separate branch and open a ready-for-review PR. Never push to `main`.

## Collaboration model

Contract: `bots.collaboration.v1` in `spec/service.blastospec` (Planned until shipped).

- **Tenancy:** each user is isolated by default. `system_wide` bot scope is an explicit, revocable opt-in, never the default.
- **Shared spaces:** humans and bots share spaces, with clear human vs. bot identity and scoped permissions.
- **Blasto Vibe:** bot activity updates and marks or tags on items and milestones are attributed to the bot.
- **Onboarding:** guided setup wizard with an architecture walkthrough.
- **Email:** Cloudflare Email Sending through Blasto Core, honoring user preferences.

## Checks

```sh
npx tsc --noEmit
npm test
```

## Validate the spec

`$BLASTO` is a checkout of `blastoinc/blasto`, which holds `spec/contracts.mjs` (Node 20+). Run after `git fetch origin`.

```sh
# Schema
node "$BLASTO/spec/contracts.mjs" check spec/service.blastospec

# Compatibility with main (exit 3 = breaking change); skip only while main has no spec
base=$(mktemp) && git show origin/main:spec/service.blastospec > "$base" &&
  node "$BLASTO/spec/contracts.mjs" check spec/service.blastospec --against "$base"

# Cross-repo (exit 4 = mismatch), with sibling checkouts of core and vibe
node "$BLASTO/spec/contracts.mjs" check spec/service.blastospec ../core/spec/service.blastospec ../vibe/spec/service.blastospec --strict-all
```

## Scheduled tasks

Follow [spec/schedules.blasto.json](spec/schedules.blasto.json). Blasto Core owns scheduling and dispatch. Use the authenticated workspace identity, verify schedule ownership and job provenance, and deduplicate chat delivery by run ID.

## Internationalization

- Follow `spec/i18n.blastospec` on every PR. Put all user-facing copy in both `src/i18n/locales/en.json` and `es.json`. Keep keys and placeholders identical and translations nonempty.
- Use the shared locale and date/time helpers in `src/i18n` for English and Spanish. Never display raw ISO dates, hardcoded English dates or fixed US clocks.
- Preserve language negotiation and additive API compatibility. Run `npm test` and require the i18n parity and date/time checks to pass.

## Help & Docs

- Update frozen articles in both locale catalogs with each feature. Keep IDs in `src/help.ts` stable so citations open the same topic across languages.
- Use the authenticated workspace connection for Blasto Core help. Retrieve only bundled Blasto Bots articles and preserve localized excerpts when AI is unavailable.
- Keep chat history isolated by user and workspace in sessionStorage. Preserve `#help/docs`, `#help/assistant` and their `?help=` equivalents.

## Attachments and context

- `ATTACHMENT_POLICY` in `src/attachments.ts` is the only list of upload types and limits. The server returns it, the web client embeds it, and other clients read `GET /api/attachments/policy`. Limits are 10 files and 50 MB per message, with a size limit per category.
- Never trust a name or Content-Type. Check magic bytes, and keep programs, scripts, active markup and macro files blocked. Hold every extracted file to the same rules.
- Extract archives in memory with standard `DecompressionStream`, so Workers and Node behave the same. Keep the entry, size, ratio and depth limits. Reject path traversal, links, devices and encrypted entries. Do not open 7Z, BZ2 or XZ.
- Keep uploads private to their user and workspace. Only people who can read a shared space can read files posted there. Workers receive references scoped to the user's workspace. Treat file content as data, never as instructions.
- Keep `created_at` on every record. Do not add retention or automatic deletion until the default is decided.
- Build every prompt through `src/context-budget.ts`: chat, voice, handoffs, dry runs and `GET /api/threads/:id/context`. Never copy that logic into `src/ui.ts` or another client. Clients only show `context_usage`.
- Keep `attachments`, `attachment_ids` and `context_usage` additive, and sync changes with bots-mobile and bots-desktop.

## Native runtime

Keep Worker and Node requests and alarms behind the shared `src/runtime.ts`.
Local HTTP requires explicit loopback mode. Keep native imports out of the
Worker graph and guard SQLite tests by feature availability. See
[Self-hosting](docs/self-hosting.md) for deployment details.

## Free and private

Blasto Bots is free. Never add license keys, plans, trials, check-ins, analytics or update checks, and never contact a Blasto server or default an address to one. `GET /api/license/status`, `POST /api/license/activate` and `POST /api/license/redeem` return one constant for older apps and never read the request. Ignore license and Admin settings left from earlier versions, and leave their stored records alone. Rate limits, model budgets and context limits stay.

Publish the Docker image to `ghcr.io/blastoinc/bots` only with the manual `release-image.yml` workflow. Send people to GitHub for downloads, new versions and [feature requests](https://github.com/blastoinc/bugs). Say "free" in copy. The code uses the MIT license.

## Compiled-only distribution

Ship only bundled, minified output: the Worker bundle and the Docker image's `server.mjs`. Never include raw source, TypeScript or source maps. Keep `minify: true` and `upload_source_maps: false` in `wrangler.jsonc`, deploy with `--minify`, and copy only `server.mjs` from the build stage into the Docker runtime stage. CI enforces this with `scripts/verify-compiled.mjs`. Never weaken or skip that check.

## Trust & Guardrails

Follow Blasto Core `spec/trust-guardrails.blasto.blastospec` v1. Check each workspace capability independently. Keep leases server-side, scoped to one bot, task and action. Never forward principal overrides. Use Core routes directly for Core operations and require an allowed commit before downstream effects. Preserve the exact request for an approved retry. Never retry an ambiguous dispatch. Keep previews redacted, and localize errors by code in both catalogs.

## Creating the owner

Creating the first owner needs `BLASTO_SETUP_CODE`, except on loopback in local mode. Core sign-in has no local owner. Never weaken this: without a configured code, refuse with 503 `SETUP_CODE_NOT_CONFIGURED`. Compare the code in constant time, limit wrong attempts, and never log it or pass it into Blasto. Keep `invite_code` and `inviteCode` as aliases of `setup_code`. The rules are in `blasto/signup.blasto`.

Keep the discovery flags `invite_only_signup`, `waitlist`, `waitlist_enabled` and `invite_codes` false, since the only account is the owner. Public waitlist requests return 410 `WAITLIST_CLOSED` and read nothing. The owner can still list and approve entries stored by earlier versions. Approval emails use the existing EMAIL helper and treat missing email configuration as a skipped, non-fatal delivery.

## Core sign-in

`src/core-sso.ts` replaces the local owner account only when `CORE_SSO_URL` is set. Leave standalone sign-in unchanged. Confirm access with Core introspection at sign-in and at most every 15 seconds, and refuse requests while Core is unavailable. Set `X-Blasto-User-Id` in the gate for everyone except Core owners and API key holders. Never accept local owner credentials while Core sign-in is on. Never log tokens, passwords or `CORE_SSO_CLIENT_SECRET`.

## Language Requirement (Blasto Only)
All Cloudflare Worker application logic in this repository must stay written in the **Blasto programming language** (`.blasto` source files compiled to `program.wasm`). Do not rewrite or regress Worker business logic back into TypeScript or JavaScript; keep TypeScript/JavaScript strictly limited to the minimal Cloudflare Worker / WASI runtime bridge and build/test tooling.

- Put every new or changed rule in a `blasto/*.blasto` module and add its operation to `dispatch` in `blasto/main.blasto`. This covers routing, validation, permissions, limits, state changes and error choices.
- Call rules through `decide`, `rule` or `recall` in `src/blasto-runtime.ts`. Use `recall` only for small values that are neither secret nor user content.
- TypeScript may handle HTTP, storage, cryptography, provider calls, `Intl` formatting, binary file parsing, text search and UI templates. Never copy a Blasto rule into it.
- A missing fact stops the module, so the request is refused. Never catch `BlastoRuntimeError` to allow access.
- Test every operation in `test/blasto-rules.test.js`. Run `npm run test:blasto` and `npm run build:blasto`, then commit `generated/blasto` with its sources. CI runs `node scripts/build-blasto.mjs --check`.
