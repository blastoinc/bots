# [Blasto](https://blasto.dev) Bots

For Node, Docker, local HTTP and required license provisioning, see [Self-hosting](docs/self-hosting.md).

Not technical? See [Install without technical knowledge](docs/SETUP.md#install-without-technical-knowledge). You need to know at most your domain, and you never paste keys. The rest of this page is for administrators and developers.

Start with the [setup walkthrough and architecture guide](docs/SETUP.md) for deployment, mobile pairing and Cloudflare Email Sending.

A small shared bot workspace with DMs, rooms, editable Markdown instructions, text files, and visible bot handoffs. One Cloudflare Worker serves the vanilla HTML UI and routes requests to a single SQLite-backed Durable Object. Its data can live in MySQL through Hyperdrive, in D1 or in the Durable Object itself. No UI build. The MySQL driver is the only runtime dependency.

**Blasto Core** runs bot tasks and manages models, difficulty, providers, tools and provider keys.

## Trust & Guardrails

Open-source [core-safety](https://github.com/blastoinc/core-safety) is always on in front of every Blasto Core deployment. It runs in enforce mode, blocks serious public safety harms (S1-S7) and fails closed on content requests. It screens bot chats, room messages and connector prompts. Core’s HTTP `403` envelope includes the code `safety_blocked`, a category and a plain-language reason. For an S4 crisis, show the caring `safe_response` with crisis resources.

Connect the workspace to Blasto Core with a bearer that has `fleet:manage`. The sidebar shows the controls advertised by `GET /api/capabilities` under `capabilities.trust_guardrails` v1. Older installations keep their existing chat flow. Issuing a scoped lease requires the Core owner role.

Use **Dry run** to inspect a draft before sending it. Review pending requests, check daily and monthly usage, and search or export the immutable audit log. **Undo** is available for reversible entries with a Core undo hook. A zero cap freezes the scope. For token or spend caps, configure the corresponding provider-enforced `BLASTO_AI_MAX_TOKENS` and `BLASTO_AI_MAX_SPEND_USD` bounds on Core.

Use **Pause bot** or **Pause all in tenant** to stop work. For a tripped breaker, reset every open rule for that bot, then resume each applicable stop with a reason. Stopped jobs, revoked leases and cancelled approvals stay inactive.

## System Context and Planning Worksheets

Open **System Context** in the sidebar to search, edit, pin or forget shared entries. Automatic learning starts enabled. Turn it off under **Learning and peer settings** to stop saving new chat preferences and worksheet decisions. Manual additions still work. Forgetting hides an entry from future context blocks and keeps an inactive record for sync. Existing chat transcripts remain unchanged.

Configure trusted Blasto Core and Blasto Vibe URLs and choose **Save and sync** to exchange all entries, including forgotten records. Blasto Bots sends no browser cookies or admin token to these URLs. Peers that require credentials can initiate sync using a Blasto Bots API key. Send an empty JSON object to `POST /api/context/system/sync` to initiate outbound sync. Supplying entries, a revision or a source service performs a local merge and returns the full snapshot plus changes since the supplied local revision.

Open **Planning Worksheets** to start from a goal, review recommended choices, add notes and save a draft. **Submit & Apply Decisions** saves the worksheet and adds answered decisions to System Context when learning is enabled. API clients can pass `learn: false` on submission. **Export Markdown** saves pending edits and downloads the summary.

When a bot asks a question, use its reply controls or send a normal chat message. A structured reply starts a new turn with the question in the conversation history.

## Deploy to Cloudflare

This section is for Blasto maintainers working from a checkout. Customers install the compiled packages with the [Blasto stack installer](docs/SETUP.md#install-without-technical-knowledge) or the [licensed Docker image](docs/self-hosting.md#run-one-instance).

Use Node 22 and a recent Wrangler 4. Sign in with `npx wrangler login`, then run:

```sh
npm run deploy:cloudflare
```

**Open the printed Blasto Bots URL immediately and finish Setup.** The first visitor who submits a valid username and password becomes the only owner. Until then, anyone who can reach the Worker can claim it, including after an upgrade from the old token gate. Restrict access during rollout if needed. Choose a unique password of at least eight characters and save it safely. Setup signs you in and locks permanently for that Durable Object.

The script checks your Cloudflare login and existing Worker secrets. Follow the prompts to supply the Blasto Core URL and token. Without an existing backend, the script clones `blastoinc/core`, installs dependencies in `cloudflare/`, deploys the backend, and sets its generated admin token. Both Workers need workers.dev URLs.

```sh
npm run deploy:cloudflare -- --dry-run
npm run deploy:cloudflare -- --core-path ../core
```

On first deployment the script asks for a database and recommends Hyperdrive with MySQL. See [Choose a database](#choose-a-database).

The dry run only prints the plan. The script saves generated backend credentials in an ignored local JSON file (mode 600) and prints the path. Back up the token securely. Repeat runs preserve existing Worker secrets and may only report that the backend URL is preserved, since Wrangler cannot read secret values. Pass `--overwrite` to replace the wiring explicitly. New credentials generated with that flag use a timestamped filename.

## Setup chat

After owner sign-in, **#setup** opens until you finish onboarding. Choose a quick reply or type an answer. The first question offers **Hyperdrive with MySQL (recommended)**, **D1** and **Built-in storage** unless the deployment already sets the database. The Durable Object saves the step, conversation and configuration after each accepted reply. Reopening the app resumes setup, including after a redeploy using the same Durable Object. You can still explore the sidebar and manage Security during setup.

1. Enter the Blasto Core URL and admin token, or select **Verify** for an existing connection. Pinned Worker credentials take precedence. Pin the URL alongside a pinned token. Setup checks `GET /api/state` with bearer authentication. The masked token goes into the same server-side settings as the Settings form. It stays out of the transcript and browser responses.
2. Optionally choose a primary repo for the active project and a routing policy. Search connected GitHub repositories, create a new one, or enter `owner/repo`. Set **Project** in Settings to target a specific project. **Skip** keeps existing defaults.
3. Select at least one provider, choose a model or enter a custom ID, and optionally choose a speed mode. Setup merges providers and routing into Blasto Core's current `/api/config` and updates the project repo list when requested. A successful sync confirms that Blasto Core accepted the configuration. It does not test model access.
4. Choose **Add provider** or **Finish** to keep your team. New workspaces include Chief of Staff, Engineer and #general. Use **+ New Bot** to add teammates.

Open **AI provider keys** to see which key each provider uses. Your personal key takes priority. Clear it to return to the global default if one exists. Owners and administrators can select **Global defaults** when Core grants access. Only Core stores the keys. Bots displays a masked hint. Never paste keys into chat.

For deployments using environment credentials on the Blasto Core agent, OpenAI uses `OPENAI_API_KEY`, Anthropic uses `ANTHROPIC_API_KEY`, xAI Grok uses `XAI_API_KEY`, Gemini uses `GEMINI_API_KEY`, OpenRouter uses `OPENROUTER_API_KEY`, and Custom uses `CUSTOM_API_KEY` for an OpenAI-compatible endpoint. Workers AI as a task provider needs a Cloudflare account ID and `CLOUDFLARE_API_TOKEN`. Local Ollama can run without an external key.

**Settings** shows onboarding status. **Re-run Setup Chat** starts a fresh conversation and retains saved configuration. **Re-sync to Blasto Core** reapplies saved choices after a backend reset while preserving unrelated configuration. Neither action reopens owner registration.

For optional concierge phrasing, uncomment `"ai": { "binding": "AI" },` in `wrangler.jsonc`. Only built-in instructions go to Workers AI. The steps and buttons are deterministic, and built-in prompts work when the binding is absent or fails. This binding is independent of the Blasto Core task provider.

## Sign in and manage security

With `CORE_SSO_URL` set, people sign in with Blasto Core and their Core role decides what they can do. A valid session opens the app. If Core can confirm the person silently, Bots loads without the sign-in card. See [Sign in with Blasto Core](docs/SETUP.md#sign-in-with-blasto-core). The rest of this section describes the local owner account.

Cloudflare Turnstile is optional. Leave `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` unset to disable it. Set both to protect browser login, setup, waitlist and recovery forms. See [Sign in with Blasto Core](docs/SETUP.md#sign-in-with-blasto-core).

Open **Security** in the sidebar. All sign-in methods grant full owner access.

- **Owner** changes the username or password after checking the current password. Credentials use salted PBKDF2-SHA256. Saving signs out other browser sessions. Signed session cookies expire after 30 days. **Sign out** revokes the current cookie.
- **GitHub** shows the callback URL (`https://<your-host>/auth/github/callback`). Register it in a GitHub OAuth app and save the client ID, client secret and one allowed GitHub username. The login page then offers **Sign in with GitHub**. The saved secret stays in the Durable Object.
- **Cloudflare Access** accepts a team domain such as `myteam.cloudflareaccess.com`, the application's AUD tag and one allowed email. Configure the Access application in Cloudflare first. The Worker verifies the assertion header or Access cookie on each request. A valid Access session can sign you straight back in after local sign-out. Sign out of Access separately. Either provider can be disabled in Security.
- **API key** generates, rotates or revokes a script credential. Copy it immediately into a secret store. Only its SHA-256 hash is retained. Rotation invalidates the previous key. The Blasto Core admin token is exclusively for outbound calls.

```sh
curl -H "Authorization: Bearer $TEAM_API_KEY" https://your-worker.example.com/api/state
```

Protected API requests without valid credentials return JSON with HTTP 401. Browser writes must come from the same origin.

## Local development

The Worker and native server share one Blasto module for their business rules, including routing, sign-in, licensing, guardrails, sharing, models, schedules, setup and uploads. The TypeScript in `src/` handles requests, storage and provider calls. The checked-in `generated/blasto/program.wasm` lets Wrangler, Docker and Node tests run without Rust.

To change `blasto/`, use Node 22, Blasto 0.8.0 and Rust with the `wasm32-wasip1` target. Set `BLASTO_BIN` to your compiler path if needed. Run `npm run test:blasto` for native and WASI tests, then `npm run build:blasto` to rebuild the release module. Run `npm run typecheck` and `npm test` before committing the module with its sources.

For Blasto maintainers. Use Node 22 and Wrangler 4 on your PATH. Install the CLI separately with `npm install -g wrangler@4` if needed.

```sh
npm ci
cp .dev.vars.example .dev.vars
# Set or remove both optional Blasto Core values.
npm run dev
```

Open the localhost URL, register the owner and follow **#setup**. Reopen Settings to test the saved connection. You can also save with no URL to explore offline. Chief of Staff, Engineer, and #general appear from the first load and are saved on the first successful POST or PUT. GETs never write, and deleted starters stay deleted.

Open a DM and use **Bot inspector** to edit the bot, its icon and its files. In a group (a `room` in the API), mention one or more members by name, e.g. `@Chief of Staff, @Engineer`. Otherwise all members take turns. Enter sends and Shift+Enter adds a line break.

Bots can delegate with a standalone `@Engineer: Review this` line or a fenced `message_bot` JSON block containing `to` and `message`. Handoffs stay in the same thread and can reach any teammate. The default limit is five hops.

- **Icons** are generated from the bot's name, role and instructions. Regenerate one, describe one, or upload an image up to 256 KB. Chat bubble colors follow the icon.
- **Model** defaults to `auto`. Choose a default in Settings or pin a model or provider in the bot inspector. Bot choices take priority over your default. A composer override applies to that message, including handoffs. Replies show the model reported by Blasto Core when available, its family and speed.
- **Speed mode** can be Standard, Fast or Speed. A message overrides the bot preference, followed by your workspace preference and then Core's default. Changing only the speed leaves automatic routing in place.
- **Voice mode** uses the browser for speech recognition and playback, and sends the transcript to Blasto Core with the chosen `voice_model`. No audio is streamed to that model. Browsers without speech recognition fall back to typing.
- **Queue or Steer** a message while a bot is replying. Queue sends it when the reply ends, in the order you wrote it. Steer stops the reply and sends it now. Text the bot already wrote stays in the chat, marked Stopped. Choose the default in Settings, or use the second button for one message. You can remove a queued message or steer with it. A `/schedule` message follows the same choice, and its schedule is created when the message is sent.
- **Reply in thread** opens a side conversation. Bots see only the parent message and its replies.
- **Pin** bots and groups to keep them at the top of the sidebar.
- **Unread badges** count bot messages per bot, group and reply thread. Viewing a conversation marks it as read. The page title and, where supported, the app icon show the total.

## Files and context

Attach files with the paperclip or drop them on the composer, in chats and in Shared Spaces. A message can carry up to 10 files and 50 MB. `GET /api/attachments/policy` lists every allowed type and limit.

| Files | Limit | What bots read |
| --- | --- | --- |
| Images (PNG, JPEG, WebP, GIF, BMP, AVIF, HEIC) | 10 MB | Dimensions. PNG, JPEG, WebP and GIF up to 4 MB are also sent as images |
| PDF | 25 MB | Text where the PDF stores it readably. Scans and some embedded fonts have none |
| Documents, presentations and EPUB | 15 MB | Text and headings |
| Spreadsheets, CSV and TSV | 15 MB | Sheets and rows |
| Text, data and source code | 5 MB | Text and outline |
| Audio and video | 25 MB | Name, size and duration when available |
| Archives | 25 MB | File list and text for ZIP, TAR, GZ and TGZ. 7Z, BZ2 and XZ are stored unopened |

The server checks the content of each file, not only its name. Programs, scripts, web pages and macro files are blocked, also inside archives. Files stay private to the uploader's workspace unless they are posted in a Shared Space, where everyone who can read the space can download them. There is no automatic deletion yet.

Blasto Bots fits each prompt to the model. It reserves room for the reply, keeps recent messages in full, summarizes older ones from the last 200, and picks the memories and file sections that match the question. Jobs also carry references to the original files so the worker can open them in the same workspace. Open **Details** below the message box to see the estimated use.

| Bots API | Request |
| --- | --- |
| POST `/api/attachments` | Multipart `file`, or JSON `name`, `content_type` and `data_base64`. Optional `space_id` or `thread_id` |
| GET `/api/attachments/:id` | Download. Add `?inline=1` to show an image |
| GET `/api/attachments/:id/inspect` | Outline, extracted text and archive contents |
| POST `/api/threads/:id/messages` or `/api/spaces/:id/messages` | Add `attachment_ids`. Text is optional with files |
| GET `/api/threads/:id/context` | Current `context_usage`. Optional `model` and `parent_id` |

## Configuration and deployment

For a manual deployment from a checkout, maintainers run `npx wrangler deploy` and complete Setup immediately. Optionally set Worker secrets with `npx wrangler secret put NAME` for each backend variable in `.dev.vars.example`. For local development use the same names in `.dev.vars`. Environment values take precedence over saved settings. Set the URL alongside an environment token to pin its destination. Changing a saved URL clears the saved token unless you supply a new one.

Each turn sends the bot's instructions, relevant memories and file sections, teammate directory and recent messages to `POST /api/tasks/submit` as a research task. See [Files and context](#files-and-context) for what is included. The bot's `difficulty` is a request field. Without a pinned model or provider, `auto_model_selection: true` asks Blasto Core to choose a model, unless smart routing is off. The job then names the connected Claude provider, or the only provider that can run it. With several other providers, Blasto Core chooses. A model picked in the composer or saved on the bot is sent as `model` with its `provider` when known. Voice turns add `mode: "voice"` and `voice_model`. Older Blasto Core versions ignore fields they do not support.

`GET /api/state` and `GET /api/ai/models` list configured models and providers, including their online status. Bots caches Core's catalog for 30 seconds per workspace connection and falls back to `/api/config` for older Core versions. `models` keeps one entry per name with Automatic first. `core_models` keeps each provider's entry. Offline entries remain visible. Bots uses built-in suggestions when no catalog is available. Known older chat IDs migrate on read and persist on the next write. History, custom IDs and voice models stay intact. Requests from a workspace that belongs to someone other than the installation owner carry `X-Blasto-User-Id`, so a Core service token uses that person's providers.

Durable Object alarms poll `GET /api/jobs/<id>` until a completed or review report arrives or the job fails. Timeouts, network errors, HTTP 408, 429 and 5xx are retried with a backoff of 2 to 30 seconds. After `poll_timeout_s` (default 180 seconds) the chat says that the reply is still running or waiting in line, and Bots keeps checking the same job for up to 24 hours. A late reply does not block settings or other bots in a group. A removed or cancelled job ends with a short note. One exchange runs per thread at a time. A message sent during an exchange needs a `send_mode`:

| Bots API | Request |
| --- | --- |
| POST `/api/threads/:id/messages` | `send_mode` `queue` or `steer`. Without it, a busy thread returns 400, or steers once the reply is past `poll_timeout_s` |
| POST `/api/threads/:id/queue/:queuedId` | `send_mode` `steer` sends a queued message now |
| DELETE `/api/threads/:id/queue/:queuedId` | Remove a queued message |
| PUT `/api/settings` | `chat_send_mode` `queue` (default) or `steer`, saved per user |

`GET /api/threads/:id/messages` lists waiting messages in `queued`, up to 20 per conversation or reply thread. Steering asks Core to stop the old job with `POST /api/jobs/<id>/stop` and never removes messages.

Every request of a turn names its provider and model in `X-Blasto-Provider` and `X-Blasto-Model`, so Core Safety can recognize frontier models. The headers always match the job body. When the provider is unknown, Bots sends neither header and Core Safety screens the job in full. If Core Safety refuses a turn, its messages stay in the chat but are left out of every later prompt.

### Push notifications

Clients register with `/api/push/register`. To send notifications, set `PUSH_WEBHOOK_URL` (and optionally `PUSH_WEBHOOK_TOKEN`, sent as a bearer token) as Worker secrets, or save an https `push_webhook_url` through `PUT /api/settings`. The environment URL takes precedence, and the token is only sent to it.

For each bot message, the Worker posts `{notification, registrations}` to that relay. `notification` has `title`, `body`, `thread`, `parent_id`, `message_id` and `badge` (total unread). `registrations` includes the device tokens and Web Push keys, so only use a relay you trust. The relay holds the APNs, FCM and VAPID credentials and sends the notifications. Without a webhook or registrations nothing is sent, and webhook failures never block messages. The web UI does not subscribe to Web Push itself.

## Blasto licensing

Every installation requires a signed Blasto Bots manifest and online approval. Configure the [installation secrets](docs/self-hosting.md) before opening Setup. Suspension pauses queued work and returns HTTP 402 until renewal. The following v1 workspace settings remain available inside an authorized installation.

- Set `BLASTO_ADMIN_URL` to your trusted Blasto Admin base URL for online checks and code redemption. Settings → License & Trial accepts a license key or an invitation code and email address. The workspace stores the activated key in its Durable Object.
- Alternatively, set the Worker secret `BLASTO_LICENSE_KEY` to manage the key through deployment. In the installation owner's default workspace, this overrides any stored key and disables activation and redemption. Other workspaces manage their own keys and verification caches.
- For offline verification only, omit the Admin URL and set `BLASTO_LICENSE_SIGNING_SECRET` as a Worker secret. Use this only on trusted deployments because the shared HMAC secret can also issue keys.
- `BLASTO_LICENSE_GRACE_HOURS` defaults to 168. During an Admin outage, a previously approved key remains valid up to this many hours after verification, capped at license expiry. Set it to 0 to disable grace. A denial clears the cached approval.

The existing authentication gate protects `GET /api/license/status`, `POST /api/license/activate` with JSON `{"license_key":"…"}`, and `POST /api/license/redeem` with JSON `{"code":"…","email":"…"}`. Successful requests return public license status.

## Help & Docs

Open **Help & Docs** in the header to search the English or Spanish articles bundled with this release. Select a category to narrow the list. In **Help Assistant**, select a citation to open its article. Desktop menus can append `#help/docs` or `#help/assistant` to the workspace URL. The equivalent query strings are `?help=docs` and `?help=assistant`.

The assistant sends up to 24 messages and matching articles to Blasto Core using the workspace connection. Core resolves the AI settings of the account associated with the token. When AI is unavailable, Blasto Bots shows article excerpts. Use **Clear chat** to erase the history in this tab. Signing out clears it too.

## API

Send JSON under `/api`. Use the bot ID for a DM and room ID for a room.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/help/docs?lang=es` | Bundled articles and categories. Omit the language to use the workspace preference or browser language. |
| POST | `/help/ask` | Send `messages` ending in a user question. Each message has a role and up to 4,000 characters of content. Optional fields include `language`, `platform` and `page`. |
| GET | `/state` | Bots with files, rooms, onboarding progress, settings without the token, and `unread: {total, threads, replies}` |
| GET | `/state/unread` | Only the unread counts, for polling. `threads` is keyed by bot or room ID and `replies` by parent message ID |
| GET | `/ai/models` | Provider and model availability, automatic routing, speed modes and model aliases |
| GET, PUT, DELETE | `/ai/keys/user/:provider` | Read effective status, set a personal override with `{api_key}` or clear it |
| GET, PUT, DELETE | `/ai/keys/global/:provider` | Manage the shared default with owner or administrator permission and Core authorization |
| POST | `/onboarding` | Send the current `revision` with `text` (or `token` at the token step), or send `action` set to `restart` or `sync` |
| POST | `/bots`, `/rooms` | Create a bot or room with a name. Rooms take a `members` array of bot IDs |
| PUT, DELETE | `/bots/:id`, `/rooms/:id` | Edit or delete. Both accept `pinned`; rooms also accept `description` |
| POST | `/bots/:id/icon` | Upload `{src, color}`, generate from `{prompt}`, or send `{}` for a new automatic icon |
| POST | `/icons/generate` | Preview an icon without saving |
| POST | `/bots/:id/files` | Add a file with `name` and `content` |
| PUT, DELETE | `/bots/:id/files/:fileId` | Edit or delete a file |
| GET | `/setup/walkthrough` | Check configuration and discover optional capabilities |
| POST | `/setup/walkthrough/progress` | Update walkthrough dismissal or mobile confirmation |
| GET, POST | `/threads/:id/messages` | Read `{messages, thinking}` or send `{"text":"Hello"}` with optional `model`, `provider`, `speed_mode`, `smart_routing`, `parent_id`, `mode` and `voice_model`. Add `?parent_id=` to read a reply thread |
| POST | `/threads/:id/voice` | Send a voice turn with `text` and the same optional fields as chat |
| POST | `/threads/:id/read` | Mark the main conversation as read, or a reply thread with `{parent_id}`. Returns the new `unread` counts |
| POST | `/push/register` | Register `{kind: "web", endpoint, keys: {p256dh, auth}}` (`kind` is optional here) or `{kind: "apns" or "fcm", token, platform, device_id}` (`platform` and `device_id` are optional). Returns `{ok, id, count}` |
| DELETE | `/push/register` | Unregister by `{id}`, `{endpoint}` or `{token, kind}` (`kind` is optional). Returns `{ok, removed, count}` |
| PUT | `/settings` | Update `core_url`, `core_token`, `core_project`, `core_submit_path`, `max_hops`, `poll_timeout_s`, `default_model`, `default_provider`, `speed_mode`, `voice_model` or `push_webhook_url` |
| GET | `/core/test` | Check Blasto Core's `/api/state` with saved credentials |
| GET | `/capabilities`, `/health` | `api_version` and capabilities. `/capabilities` also probes the core connection |
| GET | `/workers` | Worker telemetry and a fleet summary from core |
| GET, POST | `/browser/sessions`, `/bots/:id/browser/sessions` | List sessions or start one with an optional `url` and `viewport` |
| GET, DELETE | `/browser/sessions/:id` | Read or end a session |
| POST | `/browser/sessions/:id/control` | Set `controller` to `human` or `ai` |
| POST | `/browser/sessions/:id/action` | Run an `action` as `actor` `human` or `ai` (default) |
| GET | `/browser/sessions/:id/stream` | Latest frame, page, controller and action log. Poll to follow along |

Session `control`, `action` and `stream` routes also work under `/bots/:id`. The routes from `/capabilities` down return `{ok, api_version, ...}` and report failures as `{ok: false, api_version, error: {code, message}}`. AI actions fail with HTTP 409 `paused_for_human` while a human has control.

Browser and worker routes proxy the same paths on core. Without a core browser route, sessions are **simulated**: they track URL, history, control and actions in memory with a placeholder frame, load no pages, and disappear when the Durable Object restarts.

Run `npx tsc --noEmit` and `npm test`. Tests use Node 20.6+ or 22, the TypeScript compiler in memory, and mocked storage and HTTP.

## Blasto Bots remote control

Open **Remote Computer** in the navigation menu. Use **Settings → 1Password & Core Secrets** to manage logins and the connector. The existing owner authentication gate protects these APIs.

The Worker uses the workspace Core connection and project for remote actions. Setting `CORE_URL` and `CORE_API_TOKEN` as Worker secrets pins the default workspace connection for both tasks and remote actions. Use HTTPS. A configured backend must implement the corresponding `/api/remote-sessions`, `/api/secrets` and `/api/connectors/1password` routes. Backend failures surface as errors and never silently switch to preview.

- The remote agent supplies PNG, JPEG or WebP frames, either as an image response or JSON with `frame.data_url`, `width` and `height`. Input coordinates are relative to the unscaled frame.
- Fill requests contain `source`, `secret_id` or `item_id`, optional `vault_id` and a `fields` array. Core must verify the current target and control permissions, resolve credentials, generate any required TOTP, perform the fill and audit the action without recording values.
- A pending passkey request carries `id`, `type` (get or create), `origin`, `rp_id`, `expires_at` and JSON WebAuthn options in `publicKey`. The UI posts `{action:"approve", credential}` or `{action:"cancel"}`. Core must bind the response to its pending challenge and relay it for relying-party verification. Browser origin and RP ID restrictions still apply. See [WebAuthn request options](https://developer.mozilla.org/en-US/docs/Web/API/PublicKeyCredentialRequestOptions).

With no configured backend, the Durable Object runs a standalone preview. Use test data. Preview sessions accept posted frames and record input and audit metadata. They do not operate a computer, contact 1Password, inject secrets, or authenticate users. Preview logins retain metadata and field availability only. For connector tests, the configure endpoint accepts an optional `items` array of sample logins.

## Durable storage, snapshots, and fleet health

Blasto Bots supports pluggable durable object storage for uploaded bot icons, file attachments, and workspace snapshots while keeping Durable Object state lean with metadata pointers (`object_key`, `r2_key`, `storage_backend`, `sha256`, `size_bytes`, `content_type`, `created_at`).

Supported backends (with automatic fallback to Durable Object storage when none is bound):
- **Cloudflare R2** (`r2`): bind `R2_BUCKET` in `wrangler.jsonc`.
- **S3-compatible** (`s3`): configure `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_PREFIX`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
- **Microsoft Azure Blob Storage** (`azure_blob`): configure `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONTAINER`, optional `AZURE_STORAGE_ENDPOINT` / `AZURE_STORAGE_PREFIX`, and `AZURE_STORAGE_SAS_TOKEN` or `AZURE_STORAGE_KEY`.
- **Google Cloud Storage** (`gcs`): configure `GCS_BUCKET`, `GCS_PROJECT_ID`, optional `GCS_ENDPOINT` / `GCS_PREFIX`, and `GCS_HMAC_ACCESS_KEY` + `GCS_HMAC_SECRET` or `GCS_SERVICE_ACCOUNT_JSON`.

Additional versioned, backward-compatible endpoints under `/api`:
- `GET /api/capabilities`: API version and supported capabilities discovery.
- `GET /api/storage/status`, `PUT /api/storage/config`: inspect active storage backend and switch backend for new writes. Send `{"backend":"r2"}` to select a runtime backend. The `storage_backends.runtime` capability lists supported choices. Provider settings below use separate request bodies.
- `POST /api/storage/objects`, `GET /api/storage/objects/:id`: persist and serve icons/attachments through the active storage backend.
- `GET /api/snapshots`, `POST /api/snapshots`, `POST /api/snapshots/:id/restore`: save and restore workspace snapshots.
- `GET /api/health/status`, `POST /api/health/recover`: view Blasto Core fleet health, active storage backend, last context sync timestamp, and trigger worker recovery.

## Source control

Set Worker secrets `GITHUB_TOKEN`, `BITBUCKET_TOKEN` (Cloud bearer access token) or
`ORIGIN_TOKEN` for the providers you use. These credentials are separate from
GitHub sign-in. Authenticated users and API key holders share the team's tokens,
so limit each token to the repositories and operations the team needs.

Open **Source control** to choose a provider. For GitHub, search connected
repositories or create a new one. You can still enter an owner/repository pair
or paste a clone URL. Bare names default to GitHub. Save a binding to reuse a
repository for `core`, `vibe`, `bots` or `blasto`. For example, POST
`{"product":"bots","repo":"https://bitbucket.org/blastoinc/bots"}` to
`/api/vcs/bindings`, then GET `/api/vcs/prs?product=bots`.
GET `/api/vcs/github/repos` and GET `/api/github/repos` list GitHub repositories
through Blasto Core. POST either path with `{ "name", "org?", "description?",
"private?", "auto_init?", "project?", "account_id?" }` to create a repository.

All routes below use the existing authentication and the prefix `/api/vcs/`.
Pass `repo` and optional `provider` or a bound `product` in the query for reads
and in the JSON body for POST. Lists return the first page of native records.

| Route | Usage |
| --- | --- |
| `providers` | GET providers, products, API version and capabilities. Both `/api/state` and `/api/capabilities` expose `vcs_api_version` and `vcs_providers` under `capabilities`. |
| `bindings` | GET all, POST a product and repository, or DELETE with `?product=bots`. |
| `prs` | GET open PRs or POST `title`, `head`, `base` and optional `body`. |
| `prs/{number}` | GET one PR. |
| `prs/{number}/reviews` | GET reviews or POST an `event` of `approve`, `request_changes` or `comment`. Send Bitbucket review text separately as a comment. |
| `prs/{number}/comments` | GET comments or POST a `body`. |
| `prs/{number}/merge-status` | GET a read-only check. A null `mergeable` means unknown. |
| `prs/{number}/merge` | POST an explicit `method` of `merge`, `squash` or `rebase`. GitHub and Origin accept an optional head `sha`. |
| `actions` | GET workflow runs or pipelines. |
| `actions/trigger` | POST `ref` and `workflow`. Omit the workflow for the default Bitbucket pipeline. |
| `actions/{id}/cancel` | POST to cancel a run. Use the pipeline UUID on Bitbucket. |

Hosted [Origin](https://docs.grok.com/build/agents-window/api/origin) defaults to
`https://api.cursor.com/v1/origin` and supports merge and squash. A merge can
include parent PRs in a stack. For Origin Actions or rebase, configure
`ORIGIN_API_URL` with a trusted HTTPS gateway implementing the Origin PR API
and GitHub-style Actions routes. The Worker appends `/repos/{owner}/{repo}`
to that base and sends the Origin bearer token there. No operation enables auto-merge.

## Vibe projects and shared context

`GET /api/capabilities` advertises the Bots contract version (`2026-12-22`) and supported backends. `GET /api/state` includes the same version and capabilities.

Leave the Vibe URL blank to keep projects in this workspace's Durable Object. For a remote service, set `VIBE_URL` and provision `VIBE_API_TOKEN` as a Worker secret. These override Settings. For a custom connection, `PUT /api/settings` accepts `vibe_url` and an optional `vibe_token` **environment variable name** matching `VIBE_*_TOKEN`. Use HTTPS for remote services.

In a chat, choose **Create in Vibe** to create a project, then **Link Vibe project** to share future messages, including bot handoffs. Linked chats can create tasks, artifacts and subprojects. Blasto Core receives project details, subprojects and up to 20 recent events. Choose **No project** to stop sharing. Previously shared events remain in the project.

| Bots API | Request |
| --- | --- |
| GET `/api/vibe/projects?q=demo` | Search projects and subprojects |
| POST `/api/vibe/projects` | Send `name`, optional `description` and optional `parent_id` |
| POST `/api/vibe/projects/:id/actions` | Send `type` (`create_subproject`, `create_task` or `create_artifact`), `title` and optional `description` or `content` |
| POST `/api/threads/:id/link-vibe` | Send `project_id` or set it to `null` to unlink |
| POST `/api/vibe/context/sync` | Send `thread_id`, `project_id` and optional `entries` to push events and pull the latest project context |

Give each entry a stable `event_id` or `id` for deduplication. Omit entries to pull only. If sync fails during chat, Bots keeps the last snapshot and posts a warning. Retry by sending the message as an entry with its original ID.

The remote bridge expects JSON under the configured URL. It uses GET and POST on `/api/projects` (returning `{projects}` and `{project}`), PATCH on `/api/projects/:id` (returning `{project}`), POST on `/api/projects/:id/actions` (returning `{project}`, `{task}` or `{artifact}`), and GET and POST on `/api/projects/:id/context` (returning `{entries}` in chronological order and `{entry}`). The service should deduplicate concurrent writes by event ID.

## Choose a database

Every installation offers the same two standard choices. **Hyperdrive with MySQL is recommended because it is more reliable than D1. D1 is supported and fine for many cases.** Built-in Durable Object storage still works, and existing installations keep it until you switch.

| Choice | `DATABASE_PROVIDER` | Worker binding | Needs |
| --- | --- | --- | --- |
| Hyperdrive with MySQL (recommended) | `hyperdrive` | `HYPERDRIVE` | A MySQL 8 database that Cloudflare can reach |
| D1 | `d1` | `DB` | Nothing else |
| Built-in storage | `durable_object` | None | Nothing else |

The [Blasto stack installer](docs/SETUP.md#install-without-technical-knowledge) is meant to offer the first two choices and do the rest, so users never handle a database address or key. Maintainers can do it by hand from a checkout. Create the database, add its binding to `wrangler.jsonc` and deploy with one command:

```sh
DATABASE_URL='mysql://user:password@host:3306/bots' npm run deploy:cloudflare -- --database hyperdrive
npm run deploy:cloudflare -- --database d1
```

You can also pass `--mysql-url`. The script asks for the URL without echoing it if you leave it out. Commit the binding that it adds to `wrangler.jsonc`. To create the resources yourself, run `npx wrangler hyperdrive create blasto-bots --connection-string="..." --caching-disabled` or `npx wrangler d1 create blasto-bots` and fill in the commented examples. Keep Hyperdrive caching disabled and use a dedicated MySQL database whose user can create tables, read and write.

There are three places to choose:

- **At deployment**, with `--database` or the `DATABASE_PROVIDER` variable. This fixes the choice, so Setup skips the question.
- **In #setup**, as the first question. The binding must already be deployed.
- **Later**, in **Settings → Setup / Storage**. Saving a provider with a deployed binding switches to it and copies the current data.

To run MySQL without Hyperdrive on your own server, see [Self-hosting](docs/self-hosting.md#storage-and-delivery).

### How data is saved

The app reads from a local working copy (the Durable Object, or SQLite on Node). Each change is recorded there with a durable queue entry, then committed to the selected database in a transaction, normally right after the request. If the database is unreachable, Bots keeps working, retries about every 30 seconds and shows the number of waiting changes in **Setup / Storage**. A change that is still waiting exists only in the working copy.

An empty installation with `DATABASE_PROVIDER` set restores everything from the database before it serves requests. Until it can connect it returns `503 DATABASE_UNAVAILABLE`. One installation owns a database at a time. After a restore the previous installation can no longer write to it. Use a separate database for each installation. Direct edits to the tables are not read back.

The database holds the same records as the Durable Object, including saved tokens and password hashes, so restrict access to it. Migration history and recovery snapshots stay local. Files in R2 or other object storage are not copied.

## Independent storage setup

Open **Settings → Setup / Storage**. Choose each provider independently, test the configuration and save. The selections belong to Bots and are independent of Blasto Core and Vibe. Saving a database whose binding is deployed switches to it, as described above. Without the binding, only the settings are saved. Settings saved by earlier versions do not switch anything until you save them again. Object storage settings remain metadata. Saving never provisions resources.

| Provider | Required fields | Optional fields |
| --- | --- | --- |
| Database · `durable_object` (default) | None | |
| `d1` | `binding` | `database_id` |
| `hyperdrive` | `binding` | `hyperdrive_id`, `connection_env` |
| Object storage · `r2` (default) | `binding` (defaults to `BUCKET` in initial settings) | `bucket`, `endpoint`, `prefix` |
| `s3` | `bucket`, `region`, `access_key_env`, `secret_key_env` | `endpoint`, `prefix` |
| `azure_blob` | `account`, `container`, `credential_env` | `endpoint`, `prefix` |
| `gcs` | `bucket`, `project_id`, `credential_env` | `endpoint`, `prefix` |
| `local` | None | |

Use the commented binding examples in `wrangler.jsonc` for D1, Hyperdrive and R2. Keep credentials in Worker secrets. Enter only their variable names, including for Azure SAS or shared keys and GCS HMAC or service account credentials. Omit credentials and query strings from endpoints.

Read `GET /api/storage/config` for the current `config` and `database_status` (`active`, `recommended`, `choices`, `available`, `pinned`, `pending_writes` and `error`). PUT or POST to the same path replaces just the supplied sections. For example, to change the database and keep object storage unchanged, send

```json
{"database":{"provider":"hyperdrive","binding":"HYPERDRIVE"}}
```

POST that same body to `/api/storage/test` for offline validation, or send `{}` to check saved settings. Inspect `ok` and the per-field `checks`. The test makes no writes and requires no cloud credentials.

## Invite-only owner setup

Enter your invite code when creating the first owner or [request waitlist access](https://blasto.dev/#waitlist). Existing owners sign in and recover passwords as usual.

Set `BLASTO_INVITE_SERVICE_SECRET` as a Worker secret with the same value in Blasto Bots and Blasto Admin. Only send it server-side as `X-Blasto-Service-Secret` on invite redemption. Omit browser `Origin` and `Sec-Fetch-Mode` headers and keep redirects manual. Missing or rejected credentials and Admin 503 responses block setup with `503 INVITE_SERVICE_UNAVAILABLE`. Existing logins remain available. On `429 RATE_LIMITED`, wait the number of seconds in `Retry-After` before retrying. Setting `BLASTO_INVITE_CODES` bypasses redemption and logs one warning per isolate. Use it only for offline tests or CI.

`POST /api/setup` accepts `invite_code` or `inviteCode` with the owner credentials. Bots redeems the code through Blasto Admin before saving the owner. Each successful redemption consumes one use, so avoid automatic retries. Set `ADMIN_API_URL` or `BLASTO_ADMIN_URL` to override the default origin `https://admin.blasto.dev`. The offline override accepts a comma-separated list of reusable codes.

Public `POST /api/v1/waitlist` and `POST /api/waitlist` accept JSON with a name and email. Optional fields are `company`, `use_case`, `language` and `source`. A pending request does not grant access. After a successful submission, Bots stores the request for the installation owner. Open Waitlist in the sidebar to review pages of requests, approve one person or approve the selected pending rows. Approval emails the applicant a sign-in link when Cloudflare Email Sending is configured. If email is not configured, approval still succeeds and the response reports the email as skipped.

### Appearance and shared UI

The default view is Chat. The left sidebar lists bots and recent chats, with New chat and search. Below 1024px it becomes a drawer. Select your name at the bottom for Settings and Sign out. Settings holds appearance (System, Light or Dark), language and your account. Colors for Warm Light and Focused Dark live in `src/theme_ui.ts`. With Blasto Core connected, `GET` and `PUT /api/profile/theme` keep the choice in the Core profile. Otherwise it stays on the device.

Workspace settings, bot editing, Security, Schedules, Shared Spaces, voice mode, message details and other secondary controls are hidden by default. Add `?legacy_ui=1` to the workspace address to show them for one page load, or set `LEGACY_UI_ENABLED` to `true` in `src/shell_ui.ts` to show them for everyone. Hiding changes only the page. APIs, routes and permissions are the same. Sections of this README that mention those controls need the option on.

Colors, buttons, notices, the top bar, the app switcher and the phone navigation sheet come from the Blasto UI kit in `vendor/blasto-ui`. Do not edit those files here. To update them, copy the `ui` folder from `blastoinc/branding` and run `node scripts/vendor-blasto-ui.mjs`. In the web client, start every server action with `run`, `onAction` or `onSubmit` from `src/shell_ui.ts`.

### Cross-app switcher

Select the 9-dot Switch Blasto app button at the far left of the top bar to open Command Center, Blasto Core, Blasto Vibe, Blasto Pulse, Blasto Bots or Blasto Admin. Below 1024px the menu button takes its place and opens a slide-out menu with the same six apps. Signed-in and signed-out pages share this top bar, and the list stays complete when sign-in, the network or the API response is missing. Press Cmd/Ctrl+K to search those apps. Use the arrow keys and Enter to switch. Cmd/Ctrl+Enter opens a new tab. Escape dismisses the menu.

Authenticated `GET /api/app-switcher` uses the verified installation manifest and Core product scopes. Signed `tenant.instance_urls` or `instance_urls` entries keyed by app ID take precedence over `COMMAND_CENTER_PUBLIC_URL`, `CORE_PUBLIC_URL`, `VIBE_PUBLIC_URL`, `PULSE_PUBLIC_URL`, `BOTS_PUBLIC_URL` and `ADMIN_PUBLIC_URL`. The first five also accept `COMMAND_CENTER_URL`, `CORE_URL` (then `CORE_SSO_URL`), `VIBE_URL`, `PULSE_URL` and `PUBLIC_URL`, respectively. Configure public HTTPS origins without paths, credentials, queries or fragments. Local HTTP requires `BLASTO_LOCAL_MODE=true` and localhost or 127.0.0.1. When those URLs are unset, Blasto resolves sibling origins from the page hostname: `*.dev.blasto.dev` uses the matching `*.dev.blasto.dev` origins, `*.blasto.dev` uses `*.blasto.dev`, and localhost or any other host uses the production `*.blasto.dev` origins. The page embeds that list for the browser, which completes it with `BlastoUI.getDefaultApps`. Admin in the API payload still requires an explicit destination and Core operator access. Core sign-in reuses the browser session without passing credentials in links.
