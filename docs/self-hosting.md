# Self-hosting Blasto Bots

This guide is for administrators. For a guided install that needs at most your
domain, see [Install without technical knowledge](SETUP.md#install-without-technical-knowledge).

## Provision the installation

Open-source [core-safety](https://github.com/blastoinc/core-safety) is always on in front of every Blasto Core deployment. It runs in enforce mode, blocks serious public safety harms (S1-S7) and fails closed on content requests. It screens bot chats, room messages and connector prompts. Core’s HTTP `403` envelope includes the code `safety_blocked`, a category and a plain-language reason. For an S4 crisis, show the caring `safe_response` with crisis resources.

Copy `.env.example` to a private `.env` for Node or Compose. On Workers use
deployment secrets for the same license settings. Optional Cloudflare Turnstile
uses `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Leave both unset to keep
browser forms working without a bot check. Set both to enforce verification.
`TURNSTILE_REQUIRED=true` fails closed when either key is missing. Never commit
the secret. Set `BLASTO_LICENSE_KEY` to the
HMAC-SHA256 license key issued by Blasto Admin. Set `LICENSE_ED25519_PUBLIC_KEY`
to Admin's Ed25519 public key encoded as base64url SPKI DER. Optionally set
`LICENSE_TENANT_ID` to restrict the installation to one tenant. Missing or
invalid authorization locks Setup too. Keep access private until the first
owner has signed in.

Bots posts `license_key` and the optional `tenant_id` to
`/api/v1/licenses/checkin` on `ADMIN_PUBLIC_URL` (default https://admin.blasto.dev).
Admin returns `signed` with a base64url JSON payload and a base64url Ed25519
signature separated by a dot. Bots verifies the signature over the encoded
payload text. The signed products must include `bots` or `*`. A null
`expires_at` permits a non-expiring license. Set `LICENSE_RENEW_URL` to
override the signed HTTPS renewal link. The fallback opens Blasto Admin.

Requests and scheduled work check approval before execution. Active approvals
are reused for up to one minute. Idle installations check hourly. Network
failures, redirects, HTTP 408, 429, 5xx and unverifiable success responses
allow previously approved
installations up to `LICENSE_OFFLINE_GRACE_HOURS` (default 72, zero disables)
after the last approval, capped by license expiry and the signed
`nextCheckInAt` plus `offlineGraceHours`. Without usable grace, an outage
returns 503 with `Retry-After` and API code `LICENSE_UNAVAILABLE`.
An Admin denial clears approval. Suspended installations receive
402 with `LICENSE_SUSPENDED`, `suspended_unpaid` and `renewUrl`. Renew and
reload. Queued work retries within a minute. Jobs already accepted by an
external Blasto Core instance remain under its control. No customer records
are deleted on suspension. Legacy workspace HMAC verification cannot authorize
the installation.

Blasto Bots remains a paid app. The permanent `free` plan covers an individual
Blasto Vibe workspace and does not include Bots. A Free workspace may start an
opt-in 14-day evaluation of Bots with no card required. The evaluation clock
starts only when the evaluation is activated. When a current license does not
include `bots` or `*`, the installation shows a calm evaluation card instead of
the workspace. The card invites the owner to start the evaluation or choose a
plan, states that the Free Vibe workspace stays free forever, and does not list
unannounced prices. The app switcher never adds locked, upgrade or upsell rows.
When a trial or paid license ends, customer data stays in place and the Free
Vibe workspace continues uninterrupted.

## Run one instance

Run the compiled Blasto packages. You never clone a repository or build
anything. Use the
[Blasto stack installer](SETUP.md#install-without-technical-knowledge) or the
licensed Blasto Bots Docker image. The only Blasto code in the image is the
minified server bundle.

- For the private image, sign in to Docker Hub, set `BOTS_IMAGE` to the
  licensed tag, then run `docker compose pull && docker compose up -d --no-build`.
  Maintainers can build from a checkout with
  `docker compose up -d --build --pull never` and the base image available. The final image runs as user node. Minification
  reduces source exposure but cannot prevent inspection.
- On a VPS, AWS or Kubernetes use a single replica with persistent writable
  storage at `/data`, a private secret store and a TLS reverse proxy preserving
  Host. Set `PUBLIC_URL` to the external HTTPS origin. Probe `GET /healthz`
  for process liveness. SIGTERM and SIGINT drain requests and alarm work.
  Native requests are buffered with a 36 MiB limit, enough for a 25 MB file
  sent as base64. Allow the same size in the reverse proxy.
- For a private local install set `BLASTO_LOCAL_MODE=true` and open
  http://127.0.0.1:8080. Only localhost, its subdomains, 127.0.0.1 and
  [::1] allow HTTP cookies and loopback CORS. Keep the listener private.
  Compose publishes only on IPv4 loopback.

## Storage and delivery

Hyperdrive and D1 exist only on Cloudflare. On your own server connect to
MySQL directly. It is the recommended database for self-hosting too:

```sh
STORAGE_BACKEND=mysql
DATABASE_URL=mysql://user:password@db.example.com:3306/bots
SQLITE_PATH=bots.sqlite
```

Use MySQL 8 with a dedicated database whose user can create tables, read and
write. TLS with certificate and hostname checks is on by default. It is off
for localhost, 127.0.0.1 and ::1, or with `?ssl=false` on a trusted private
network. For a private CA set `NODE_EXTRA_CA_CERTS`. SQLite keeps a local
working copy at `SQLITE_PATH`, and every change is then committed to MySQL.
To move an existing SQLite installation, keep its file and set the two
variables. Its data is copied on the first start. With an empty SQLite file
Bots restores from MySQL. See [how data is saved](../README.md#how-data-is-saved)
for outages and ownership. Leave `DATABASE_PROVIDER` unset on Node.

SQLite alone uses `SQLITE_PATH` and supports migration snapshots. PostgreSQL uses
`STORAGE_BACKEND=postgres`, a dedicated `DATABASE_URL` with TLS and the
`psql` client on PATH (included in Docker). Grant table creation and CRUD.
Each synchronous KV operation starts a client process. Use this option for
low traffic. SQLite migration and recovery endpoints are unavailable on
PostgreSQL. Back up the database and object directory or bucket together.

Choose `OBJECT_STORAGE_BACKEND=local` with `OBJECT_STORAGE_PATH` or `s3`
with the HTTPS path-style endpoint, region, bucket, optional prefix and
access keys listed in the example. MinIO uses the same SigV4 settings.
Local disk uses the existing R2 pointer shape. Keep the directory private.
On Workers retain BotsDO and optionally bind R2_BUCKET with backend `r2`.
Without an object binding the existing Durable Object fallback remains.

Use `SMTP_HOST`, port 465, `SMTP_SECURE=true`, user, password and
`EMAIL_FROM` for implicit TLS with AUTH PLAIN. Plaintext mode supports
only a trusted unauthenticated relay. Workers retain the EMAIL binding.
Without a transport, messages stay in the development outbox.
