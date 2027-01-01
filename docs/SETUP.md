# Set up Blasto Bots

Start with one workspace and a test conversation. You can explore the interface before connecting a model or enabling email.

## Install without technical knowledge

The Blasto stack installer ([`blastoinc/stack-installer`](https://github.com/blastoinc/stack-installer)) handles the technical setup, in a graphical app or on the command line. You need to know at most your domain. You never paste keys, tokens or a database address.

The installer keeps your data in Hyperdrive with MySQL. You do not choose a database. Afterwards, open your Bots address and sign in with your Blasto Core account. Setup does not ask about the database. It does ask which AI provider and model your bots should use, but never for that provider's key. Blasto Core uses its default routing.

The installer is still in development. Until it is available, ask the person who manages your hosting to run the free Docker image as described in [Self-hosting](self-hosting.md#run-one-instance). See also [what the installer sets](#what-the-installer-sets).

## 1. Understand what runs where

```text
Flutter bots-mobile ↔ Blasto Bots (bots.blasto.dev) ↔ Blasto Core (core.blasto.dev)
                            ↕                              ↕
                    BotsDO and SQLite              task workers and models
                            ↓
              MySQL through Hyperdrive, or D1
                            ↓
                    Cloudflare Email Sending

Flutter vibe-mobile ↔ Blasto Vibe (vibe.blasto.dev)
```

Blasto Bots serves the browser and JSON API. Requests for one deployment go to the same Durable Object named `default`. Its SQLite-backed storage holds a working copy of the owner, configuration, conversations, files and task queue. Changes are committed to the database the installer chose. Hyperdrive with MySQL is the installer choice. See [Choose a database](../README.md#choose-a-database). An alarm submits tasks to Blasto Core and polls for results. A task can include instructions, files, teammate names, recent messages and a summary of older ones. Choose a trusted backend.

Blasto Vibe is a companion service. Configure its connection to the intended Core project and Bots workspace in the companion deployment where supported. The walkthrough checks the supplied Core and Vibe URLs for valid configuration. This Worker has no shared identity, automatic conversation sync or Vibe provisioning protocol.

## 2. Try a local workspace

This section works from a checkout. The [Blasto stack installer](#install-without-technical-knowledge) and the [Docker image](self-hosting.md#run-one-instance) need none.

Install Node 22 and Wrangler 4. From the root of the `blastoinc/bots` checkout run

```sh
npm ci
cp .dev.vars.example .dev.vars
```

Before starting Wrangler, remove the two placeholder backend variables from the copy or replace both with your own URL and token. Keep `BLASTO_LOCAL_MODE="true"`, which lets you create the owner on localhost without a setup code. For local email testing set `DEV_OUTBOX="true"` in that file. Keep it private. Run `npx wrangler dev`. Open the printed localhost URL and create the owner. The architecture walkthrough lives in Blasto Core or the installer. Local data stays separate from production.

## 3. Deploy the Worker and database

The commands in this section deploy from a checkout. Step 4 applies to every installation.

1. Run `npx wrangler login` and `npx wrangler whoami`. Check the target account.
2. Keep the existing Worker name, `BOTS` binding, `BotsDO` class and SQLite migration in `wrangler.jsonc` when upgrading. Wrangler applies the migration on first deployment.
3. Run `npm run deploy:cloudflare -- --database hyperdrive` with `DATABASE_URL` set to your MySQL URL, or use `--database d1`. Both create the binding if it is missing. To keep built-in storage run `npx wrangler deploy`. For a custom host, add your domain under the Worker's domains and routes. Protect every enabled hostname.
4. **Create the owner with your setup code.** `npm run deploy:cloudflare` sets `BLASTO_SETUP_CODE` if the Worker has none, saves it in a private file and prints the path. After `npx wrangler deploy`, make up a long random code yourself and save it with `npx wrangler secret put BLASTO_SETUP_CODE`. Until a code is set, nobody can create the owner. See [Create the owner](../README.md#create-the-owner). Choose a unique password of at least eight characters. Enter a recovery email now or add it later from the owner recovery flow.
5. Use a separate Worker and Durable Object namespace for each independent tenant. A project, room or bot does not isolate users. Every accepted credential has full owner privileges. Keep the same tenant resources across upgrades.

### What the installer sets

An installer or script must supply these values itself and never ask the user for them. Setup uses the connected database and offers **Verify** instead of asking for the Core URL and token.

| Purpose | Cloudflare | Node or Docker |
| --- | --- | --- |
| Database choice | `DATABASE_PROVIDER` set to `hyperdrive` (recommended) or `d1` | `STORAGE_BACKEND=mysql` |
| Database connection | Binding `HYPERDRIVE` or `DB` | `DATABASE_URL` |
| Blasto Core | Secrets `CORE_URL` and `CORE_API_TOKEN` | The same names |
| Setup code for the first owner | Secret `BLASTO_SETUP_CODE` | The same name |
| Optional Turnstile | `TURNSTILE_SITE_KEY` and secret `TURNSTILE_SECRET_KEY` | The same names |
| Domain | A custom domain route on the Worker | `PUBLIC_URL` and a TLS proxy |

On Cloudflare, `npm run deploy:cloudflare -- --database hyperdrive` runs without prompts when `DATABASE_URL`, `CORE_URL` and `CORE_API_TOKEN` are in its environment. Use `--database d1` without `DATABASE_URL` for D1. Pass `--database` on every later run too, so that the choice stays fixed. It uses `BLASTO_SETUP_CODE` from its environment, or makes one up and prints it if the Worker has none. It never replaces an existing code with one that it made up. The command does not set the domain.

For optional object storage, provision a private R2, S3 or GCS bucket or an Azure Blob container in the service handling large artifacts. Give that service access only to its tenant's objects, configure its supported storage adapter and test a write and read with a disposable file. Use an R2 binding for a compatible Worker or the service's secret store for external provider credentials. This repository stores text files in SQLite. It has no external storage adapter, so adding a bucket alone leaves the database unchanged.

## 4. Connect a provider and companion services

Open **#setup**. Setup uses the connected database. If the deployment already sets the Blasto Core connection, select **Verify**. Otherwise an administrator supplies the Core URL and its admin token. To pin the connection, use `npx wrangler secret put NAME` for both `CORE_URL` and `CORE_API_TOKEN`. Each takes precedence over its older name, `FOREMAN_URL` or `FOREMAN_API_TOKEN`, and over saved settings.

Choose a project repository or skip it. Select a provider and model, set provider credentials on the task worker, then finish setup. Blasto Core uses its default routing. The architecture walkthrough lives in Blasto Core or the installer. After the workspace loads or saves a Core connection, Bots posts `{"client":"bots"}` to Core `/api/setup/walkthrough/progress` once so Core can mark the Blasto Bots and Blasto Vibe walkthrough step complete. A missing route or network error does not block startup or sign-in. Send a short DM to confirm a real model can answer.

The deployment helper accepts `--core-url` and `--core-token` for an existing connection or `--core-path` for a local checkout. The original `--foreman-*` flags still work. Set `VIBE_URL` for Blasto Vibe. Check the same project in each service before sharing data.

## 5. Enable Cloudflare Email Sending

1. Use a domain you control. For Blasto Inc's domain, run `npx wrangler email sending enable blasto.dev`. Substitute your own domain and sender when appropriate. Complete the DNS steps shown by Cloudflare and wait for verification.
2. Uncomment the following line in `wrangler.jsonc` only after onboarding.

   ```jsonc
   "send_email": [{ "name": "EMAIL" }],
   ```

3. Configure optional Worker variables `EMAIL_FROM` (defaults to `bots@blasto.dev`), `EMAIL_FROM_NAME` (Blasto Bots) and `EMAIL_REPLY_TO` (defaults to the sender). Use a sender on your verified domain. The native binding needs no REST token. Keep `DEV_OUTBOX` unset in production. Run `npx wrangler deploy`.
4. Send a test with `POST /api/email/test`. Check the inbox separately from the acceptance status. If you signed up before enabling delivery, request a fresh verification code. Paste it in **Verify Email** on the sign-in page.
5. Save notification preferences through `/api/notifications/email/preferences`. Verified owners receive security alerts independently of those choices. Invitations share a location only. They never create another account or send credentials.

Without the binding, the latest 50 messages live in memory in the current isolate and disappear on eviction. Tests can inspect `outbox` from `src/email.ts`. The local logging flag prints sensitive codes to your terminal. Never use shared logs for this. A binding failure reports a failed test and leaves the account usable.

## 6. Pair Flutter clients and secure access

In a compatible **bots-mobile** build, enter the HTTPS workspace base URL such as `https://bots.blasto.dev`. Use the supported sign-in flow or an API key if the client supports bearer authentication. Keep it in device secure storage. Confirm the expected bots and rooms appear. For **vibe-mobile**, use the Vibe URL and its own credentials. Check the intended project there. Never copy a Core admin token into a client.

To create the API key, sign in to Blasto Bots in a browser as the installation owner. Open the browser's developer tools, choose **Console** and run:

```js
(await (await fetch("/api/security/apiKey", { method: "POST" })).json()).key
```

Copy the key now. Blasto Bots stores only its hash and cannot show it again. Running this again replaces the key and disconnects every device that uses the old one. To revoke it without a new one, use `method: "DELETE"` instead.

Mark mobile pairing in the Blasto Core setup checklist after checking the device. Older clients need no changes. This confirmation is manual because the Worker has no device registry. Open Settings in Bots to reach that Core setup link.

Local sessions expire after 30 days. GitHub and Cloudflare Access can also authenticate the owner as described in the [README](../README.md). If locked out, select **Forgot Password**, enter the verified address, then paste the code into **Reset Password** with a new password. A successful reset invalidates local sessions. Rotate a compromised API key separately and review external identity sessions.

### Sign in with Blasto Core

One Core account can open Blasto Bots and every other Blasto app. Register a client for the app `bots` in Core with these addresses:

- Redirect: `https://BOTS_HOST/api/auth/sso/callback`
- After sign-out: `https://BOTS_HOST/`
- Back-channel logout: `https://BOTS_HOST/api/auth/sso/backchannel-logout`

Then configure Blasto Bots:

| Setting | Value |
| --- | --- |
| `CORE_SSO_URL` | HTTPS address of Core, equal to its token issuer. Setting it turns Core sign-in on. |
| `CORE_SSO_CLIENT_ID` | Client ID in Core. Default `bots`. |
| `CORE_SSO_CLIENT_SECRET` | Client secret. On Workers store it with `npx wrangler secret put CORE_SSO_CLIENT_SECRET`. |
| `CORE` | Optional Worker service binding to Core for server calls. |

- **Access.** Core owners act as the installation owner and see its existing workspace. Everyone else with a Blasto Bots role has a separate workspace. A viewer can read and use Help. Changes need the permission `bots:chat`, `bots:manage` or `bots:admin`.
- **Already signed in.** A valid Blasto Bots session opens the app. If Core already has a session, Bots asks Core once with a silent check and loads the app when that succeeds. If that check finds no Core session, Bots shows **Sign in with Blasto Core** and waits 90 seconds before it checks again. The wait starts only after the check finishes and ends as soon as someone signs in. After **Sign out**, Bots does not check again until the next sign-in.
- **Timing.** A changed role or ended session takes effect within 15 seconds. Requests that arrive together share one check. While someone uses Blasto Bots, the next check runs in the background from 10 seconds on, so nobody waits for it. After a pause the first request waits for Core. Sign-out in Core reaches Blasto Bots immediately, and **Sign out** here ends the Core session too. If Core is unavailable, requests return 503 and sessions resume when it is back.
- **Local credentials.** Owner password, GitHub and Cloudflare Access sign-in are off. The API key for paired apps keeps full installation access, whatever the Core role of the person using it. [Revoke it](#6-pair-flutter-clients-and-secure-access) if you do not need it.
- **Older apps.** `POST /api/login` accepts a Core username and password. Accounts that need two-factor authentication must sign in from a browser.
- **Turnstile.** Leave `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` unset to keep browser forms working without a bot check. Set both to require a valid token on login, setup, password recovery and email verification. Partial configuration, or `TURNSTILE_REQUIRED=true` without both keys, fails closed. Store the secret with `npx wrangler secret put TURNSTILE_SECRET_KEY`. Native apps keep using system-browser Core PKCE sign-in.
- **Going back.** Remove `CORE_SSO_URL` and deploy to use the local owner account again. If there was never one, the person with the setup code creates it.

## API quick reference

Use JSON with the same origin for browser writes. Unless marked public, these operations require owner authentication.

| Method and path | Body or result |
| --- | --- |
| GET /api/auth/session | Public sign-in status, `setup_required`, `setup_code_required`, `sso_enabled` and `sso_login_url` |
| GET /api/auth/sso/login | Public, redirects to Blasto Core |
| POST /api/auth/sso/backchannel-logout | Signed `logout_token` from Blasto Core |
| GET /api/setup/walkthrough | Six steps, `api_version`, `capabilities`, email check and progress |
| POST /api/setup/walkthrough/progress | Optional booleans `dismissed` and `mobile` |
| POST /api/login | Public `username` and `password`. Five failed attempts per client per 15 minutes. Optional `cf-turnstile-response` when Turnstile is configured |
| POST /api/auth/forgot-password | Public `email`, generic success, five requests per workspace per 15 minutes |
| POST /api/auth/reset-password | Public `token` and `password` |
| POST /api/auth/verify-email/request | Empty object, uses saved owner address |
| POST /api/auth/verify-email/confirm | Public `token` |
| GET or PUT /api/notifications/email/preferences | Read or update `human_needed`, `bot_activity`, `worker_health` |
| GET /api/email/status | Sender, binding, verification and last test status |
| POST /api/email/test | Empty object, sends to owner |
| POST /api/invites | Recipient `email` |

## Check the speed

Open the developer tools of the browser while you are signed in. The times stay there. Blasto Bots never sends them anywhere.

- **Network, Timing tab of an `/api/` request.** `bots` is the time in Blasto Bots itself, mostly waiting for Blasto Core. On Cloudflare, `worker` is the same request seen from the data center near the browser. If `worker` is often far above `bots`, the installation is far from its users. Cloudflare creates the Durable Object near the first request and does not move it later, so make the first visit from where most people work. A request with `wait` in its address waits on purpose while a bot replies.
- **Performance panel.** `blasto first screen` lasts from opening the page to the list of chats, `blasto chat opened` from choosing a chat to its messages, and `blasto first word` from sending a message to the first word of the reply.

## Troubleshooting

- **503 `SETUP_CODE_NOT_CONFIGURED`** - The installation has no setup code yet. Choose one, save it as `BLASTO_SETUP_CODE` and restart or deploy. On Cloudflare, `npm run deploy:cloudflare` sets one and saves it in a private file.
- **403 `SETUP_CODE_INVALID`** - The code differs from `BLASTO_SETUP_CODE`. Capital letters matter. After five wrong codes wait 15 minutes.
- **503 `DATABASE_UNAVAILABLE`** - A new installation cannot reach its database. Check the binding, the MySQL user's permissions and that Hyperdrive points to MySQL. It retries about every 30 seconds.
- **Changes waiting to be saved** - Read `GET /api/storage/status` for the count and the last error. Changes stay in the Durable Object until the database accepts them.
- **Missing code** - Check the binding, sender domain, spam folder and saved address. Only the newest code of each type works. Codes expire after 30 minutes. Wait for the rate limit to clear before requesting another.
- **401 or wrong workspace** - Check the hostname, Access policy and API key. Rotation invalidates the previous key. Confirm the correct Worker and namespace before registering another owner.
- **Provider pending** - Verify the URL and token together. Confirm the backend allows configuration reads and has a provider. Re-sync saved choices from Settings and check worker credentials.
- **Task stuck** - Check the backend job and worker logs. A reply may take a few minutes before the chat says it is still working. The job is then checked for up to 24 hours. Health notifications reflect task failures. This Worker does not monitor unrelated deployments.
